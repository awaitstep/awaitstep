import type { AlertStore, DatabaseAdapter } from '@awaitstep/db'
import type { InstanceRulesRow, InstanceStore } from '@awaitstep/db/self-host'
import {
  DOMAIN_NOT_ALLOWED,
  EMAIL_UNVERIFIED,
  LAST_INSTANCE_OWNER,
  ORG_CREATION_OFF,
  emailDomainAllowed,
  inviteDomainProblem,
  isSelfHostSwitch,
  type SelfHostSwitch,
  signInLinkWithheld,
  signInRefusalCode,
  signUpProblem,
} from '@awaitstep/ir/self-host'
import { isNodeLimit } from '@awaitstep/ir'
import type { AccessPolicy, ExtensionSettings } from '../lib/access-policy.js'
import { createLogger } from '../lib/logger.js'
import { recordInstanceAudit } from './audit.js'

const log = createLogger('instance-rules')

/** How long a process answers from the rules it last read. A save clears it at once in that process. */
export const RULES_CACHE_MS = 30_000

/** How long "this person has a second step" is remembered; never remembered when they have none. */
const SECOND_STEP_CACHE_MS = 30_000
const SECOND_STEP_CACHE_MAX = 5_000

/** An install whose settings row is missing: nothing is restricted. */
const OPEN_RULES: InstanceRulesRow = {
  signups: 'open',
  allowedDomains: [],
  orgCreation: 'anyone',
  requireSecondStep: false,
  disabledFeatures: [],
  auditLog: true,
  registryUrl: null,
  cloudflareObservability: null,
  nodeLimit: null,
  setupAt: null,
  hasOwner: false,
}

export interface InstanceRulesOptions {
  /**
   * Addresses that own the instance (`INSTANCE_OWNER_EMAIL`). When any is set,
   * the oldest account no longer becomes owner on its own.
   */
  ownerEmails?: readonly string[]
  /** Whether the instance has Cloudflare OAuth: pasted tokens can't be switched off without it. */
  hasCloudflareOAuth?: boolean
  now?: () => number
  /** Told of a new owner. */
  alerts?: AlertStore
}

export interface InstanceRules {
  /** The rules, read at most once per `RULES_CACHE_MS`. */
  get(): Promise<InstanceRulesRow>
  /** Forget the cached rules: the next read is from the database. */
  clear(): void
  /**
   * Whether `INSTANCE_OWNER_EMAIL` is set while no account owns the instance,
   * read past the cache: another process may have granted an owner since.
   */
  ownerMissing(): Promise<boolean>
  /** Who may come in and what they do first: what `createAuth` and the app run by. */
  readonly access: AccessPolicy
  /** The switches, audit log, registry and node limit an owner set, as the app reads them. */
  readonly settings: ExtensionSettings
}

/**
 * The owner-set switches that apply: pasted Cloudflare tokens stay on while
 * the instance has no Cloudflare OAuth, whatever was saved when it had one —
 * or there would be no way left to connect an account.
 */
export function appliedSwitches(
  saved: readonly string[],
  hasCloudflareOAuth: boolean,
): SelfHostSwitch[] {
  return saved
    .filter(isSelfHostSwitch)
    .filter((name) => hasCloudflareOAuth || name !== 'connections.apiTokens')
}

/** `"A@x.com, b@y.com"` → `['a@x.com', 'b@y.com']`. */
export function parseOwnerEmails(value: string | undefined): string[] {
  return (value ?? '')
    .split(',')
    .map((email) => email.trim().toLowerCase())
    .filter((email) => email.includes('@'))
}

export function createInstanceRules(
  store: InstanceStore,
  db: Pick<DatabaseAdapter, 'hasSecondStep'>,
  options: InstanceRulesOptions = {},
): InstanceRules {
  const now = options.now ?? Date.now
  const ownerEmails = [...(options.ownerEmails ?? [])]
  const hasCloudflareOAuth = options.hasCloudflareOAuth ?? false
  let cached: { rules: InstanceRulesRow; at: number } | null = null
  // Once true it stays true: the last owner can't be removed or deleted.
  let ownerKnown = false
  // Warned once that INSTANCE_OWNER_EMAIL has no owner behind it yet: a typo
  // is one clear line per process, not one per sign-in.
  let warnedNoOwner = false
  const withSecondStep = new Map<string, number>()
  // The switches as of the rules last read, kept while the saved list is the same one.
  let switches: { from: readonly string[]; applied: SelfHostSwitch[] } | null = null

  async function get(): Promise<InstanceRulesRow> {
    if (cached && now() - cached.at < RULES_CACHE_MS) return cached.rules
    return read()
  }

  async function read(): Promise<InstanceRulesRow> {
    const rules = (await store.getRules()) ?? OPEN_RULES
    cached = { rules, at: now() }
    if (rules.hasOwner) ownerKnown = true
    return rules
  }

  const isNamedOwner = (email: string) => ownerEmails.includes(email.trim().toLowerCase())

  async function ownerMissing(): Promise<boolean> {
    if (ownerEmails.length === 0 || ownerKnown) return false
    return !(await read()).hasOwner
  }

  /** A new owner, in every organization's log (none yet for an install's first account). */
  const joined = (userId: string, how: string) =>
    recordInstanceAudit(
      store,
      {
        userId,
        event: 'instance.owner_join',
        facts: { name: '', reason: how },
      },
      options.alerts,
    )

  async function secondStepMissing(user: {
    id: string
    twoFactorEnabled?: boolean | null
  }): Promise<boolean> {
    if (user.twoFactorEnabled) return false
    if (!(await get()).requireSecondStep) return false
    const until = withSecondStep.get(user.id)
    if (until !== undefined && until > now()) return false
    if (!(await db.hasSecondStep(user.id))) return true
    if (withSecondStep.size >= SECOND_STEP_CACHE_MAX) withSecondStep.clear()
    withSecondStep.set(user.id, now() + SECOND_STEP_CACHE_MS)
    return false
  }

  const access: AccessPolicy = {
    secondStepMissing,
    refusalCode: signInRefusalCode,
    async signedIn(userId) {
      // Runs on every sign-in: a failure here must not fail the sign-in. The
      // invite stays (the grant is one transaction) and the next sign-in uses it.
      try {
        if (await store.acceptOwnerInvite(userId)) {
          cached = null
          ownerKnown = true
          await joined(userId, 'By an owner invite')
          return
        }
        if (ownerEmails.length > 0) {
          if (await store.grantOwnerByEmail(userId, ownerEmails)) {
            cached = null
            await joined(userId, 'Named in INSTANCE_OWNER_EMAIL')
          } else if (!warnedNoOwner && (await ownerMissing())) {
            // Someone else signed in first, the named account isn't verified,
            // or the address is mistyped: the log can't tell which, so it
            // says what the operator checks.
            warnedNoOwner = true
            log.warn(
              'INSTANCE_OWNER_EMAIL is set, but no account has become owner yet, so this instance has no owner. The named address becomes owner when it signs in verified; if it already has, check INSTANCE_OWNER_EMAIL and sign in again.',
            )
          }
          return
        }
        if (ownerKnown) return
        const claimed = await store.claimOwner()
        ownerKnown = true
        if (claimed) {
          cached = null
          log.info('The first account on this instance became its instance owner')
          await joined(claimed, 'The first account on the instance')
        }
      } catch (err) {
        log.error('Failed to settle instance ownership at sign-in', {
          error: err instanceof Error ? err.message : String(err),
        })
      }
    },
    async deleteUserProblem(userId) {
      return (await store.isOnlyOwner(userId)) ? LAST_INSTANCE_OWNER : null
    },
    async signUpProblem(email, verified) {
      if (verified && isNamedOwner(email)) return null
      const facts = await store.signUpFacts(email)
      if (!facts) return null
      // An owner invite lets the address in whatever the domain list says.
      if (verified && facts.ownerInvited) return null
      if (verified) return signUpProblem(email, facts)
      // An address a provider hasn't checked proves nothing: where a rule
      // goes by the address (a domain, an invitation), it gets no account.
      return facts.allowedDomains.length > 0 || facts.signups === 'invited'
        ? EMAIL_UNVERIFIED
        : null
    },
    async signInProblem(user) {
      const verified = user.emailVerified === true
      if (verified && isNamedOwner(user.email)) return null
      const { allowedDomains } = await get()
      if (allowedDomains.length === 0) return null
      // A proven address inside the list needs nothing more.
      if (verified && emailDomainAllowed(user.email, allowedDomains)) return null
      // An owner, or someone invited to be one, outside the list still signs in.
      const standing = await store.ownerStanding(user.id, user.email)
      if (standing.byId) return null
      if (!verified) return EMAIL_UNVERIFIED
      return standing.byEmail ? null : DOMAIN_NOT_ALLOWED
    },
    async emailLinkWithheld(email) {
      if (isNamedOwner(email)) return false
      const facts = await store.signUpFacts(email)
      if (!facts) return false
      // An owner, or someone invited to be one, outside the list still signs in.
      const outside = !emailDomainAllowed(email, facts.allowedDomains)
      if (outside && !facts.isOwner && !facts.ownerInvited) return true
      return signInLinkWithheld(facts)
    },
    async createOrganizationProblem(user) {
      if ((await get()).orgCreation !== 'owners') return null
      return (await store.isOwnerId(user.id)) ? null : ORG_CREATION_OFF
    },
    async inviteProblem(email) {
      const { allowedDomains } = await get()
      return emailDomainAllowed(email, allowedDomains) ? null : inviteDomainProblem(email)
    },
  }

  const settings: ExtensionSettings = {
    async disabledFeatures() {
      const saved = (await get()).disabledFeatures
      if (switches?.from !== saved) {
        switches = { from: saved, applied: appliedSwitches(saved, hasCloudflareOAuth) }
      }
      return switches.applied
    },
    async auditOn() {
      return (await get()).auditLog
    },
    async registryUrl() {
      return (await get()).registryUrl
    },
    async deployLogging() {
      return (await get()).cloudflareObservability
    },
    // One limit for every organization on the instance; a stored value out of
    // the bounds (edited by hand) is no setting.
    async nodeLimit() {
      const saved = (await get()).nodeLimit
      return isNodeLimit(saved) ? saved : null
    },
    async publicInfo() {
      const rules = await get()
      return {
        signups: rules.signups,
        orgCreation: rules.orgCreation,
        requireSecondStep: rules.requireSecondStep,
        setupDone: rules.setupAt !== null,
        auditLog: rules.auditLog,
      }
    },
  }

  return {
    get,
    clear: () => {
      cached = null
    },
    ownerMissing,
    access,
    settings,
  }
}
