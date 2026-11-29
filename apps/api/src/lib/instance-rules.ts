import type { DatabaseAdapter, InstanceRulesRow } from '@awaitstep/db'
import {
  DOMAIN_NOT_ALLOWED,
  EMAIL_UNVERIFIED,
  LAST_INSTANCE_OWNER,
  ORG_CREATION_OFF,
  emailDomainAllowed,
  isSelfHostSwitch,
  type SelfHostSwitch,
  signUpProblem,
  type OssFeature,
  signInLinkWithheld,
} from '@awaitstep/ir'
import type { AuthOptions } from '../auth/config.js'
import { recordInstanceAudit } from './audit.js'
import { createLogger } from './logger.js'

const log = createLogger('instance-rules')

/** How long a process answers from the rules it last read. A save clears it at once in that process. */
export const RULES_CACHE_MS = 30_000

/** How long "this person has a second step" is remembered; never remembered when they have none. */
const SECOND_STEP_CACHE_MS = 30_000
const SECOND_STEP_CACHE_MAX = 5_000

/** An install with no settings row yet, or with Instance settings switched off: nothing is restricted. */
const OPEN_RULES: InstanceRulesRow = {
  signups: 'open',
  allowedDomains: [],
  orgCreation: 'anyone',
  requireSecondStep: false,
  disabledFeatures: [],
  auditLog: true,
  registryUrl: null,
  setupAt: null,
  hasOwner: false,
}

export interface InstanceRulesOptions {
  /** False where Instance settings are switched off (a hosted service): no rule applies, nobody becomes owner. */
  enabled?: boolean
  /**
   * Addresses that own the install (`INSTANCE_OWNER_EMAIL`). When any is set,
   * the oldest account no longer becomes owner on its own.
   */
  ownerEmails?: readonly string[]
  now?: () => number
}

export interface InstanceRules {
  readonly enabled: boolean
  /** Instance settings are switched off here (`instance.settings`): from now on no rule applies. */
  switchOff(): void
  /** The rules, read at most once per `RULES_CACHE_MS`. */
  get(): Promise<InstanceRulesRow>
  /** Forget the cached rules: the next read is from the database. */
  clear(): void
  /** The switches an owner turned off on the page. */
  disabledFeatures(): Promise<OssFeature[]>
  /** Whether new audit events are written: always, unless an owner turned the audit log off. */
  auditOn(): Promise<boolean>
  /** The node registry an owner chose, or null for the configured one. */
  registryUrl(): Promise<string | null>
  /** A session was created: an owner invite for the person's address is used, and the install gets its owner if it has none. */
  signedIn(userId: string): Promise<void>
  /** Why this person may not delete their account over the install, or null. */
  deleteProblem(userId: string): Promise<string | null>
  /** Whether the instance asks this person to add a second step before anything else. */
  secondStepMissing(user: { id: string; twoFactorEnabled?: boolean | null }): Promise<boolean>
  /** The hooks `createAuth` runs; each answers "no problem" while switched off. */
  readonly auth: NonNullable<AuthOptions['instance']>
}

/**
 * The owner-set switches that apply: pasted Cloudflare tokens stay on while
 * the install has no Cloudflare OAuth, whatever was saved when it had one —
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
  db: DatabaseAdapter,
  options: InstanceRulesOptions,
): InstanceRules {
  const now = options.now ?? Date.now
  let enabled = options.enabled ?? true
  const ownerEmails = [...(options.ownerEmails ?? [])]
  let cached: { rules: InstanceRulesRow; at: number } | null = null
  // Once true it stays true: the last owner can't be removed or deleted.
  let ownerKnown = false
  const withSecondStep = new Map<string, number>()

  async function get(): Promise<InstanceRulesRow> {
    if (!enabled) return OPEN_RULES
    if (cached && now() - cached.at < RULES_CACHE_MS) return cached.rules
    const rules = (await db.getInstanceRules()) ?? OPEN_RULES
    cached = { rules, at: now() }
    if (rules.hasOwner) ownerKnown = true
    return rules
  }

  const isNamedOwner = (email: string) => ownerEmails.includes(email.trim().toLowerCase())

  /** A new owner, in every organization's log (none yet for an install's first account). */
  const joined = (userId: string, how: string) =>
    recordInstanceAudit(db, {
      userId,
      event: 'instance.owner_join',
      facts: { name: '', reason: how },
    })

  const rules: InstanceRules = {
    get enabled() {
      return enabled
    },
    switchOff: () => {
      enabled = false
      cached = null
    },
    get,
    clear: () => {
      cached = null
    },
    async disabledFeatures() {
      return (await get()).disabledFeatures.filter(isSelfHostSwitch)
    },
    async auditOn() {
      return (await get()).auditLog
    },
    async registryUrl() {
      return (await get()).registryUrl
    },
    async signedIn(userId) {
      if (!enabled) return
      // Runs on every sign-in: a failure here must not fail the sign-in. The
      // invite stays (the grant is one transaction) and the next sign-in uses it.
      const accepted = await db.acceptInstanceOwnerInvite(userId).catch((err: unknown) => {
        log.error('Failed to use an owner invite', {
          error: err instanceof Error ? err.message : String(err),
        })
        return false
      })
      if (accepted) {
        cached = null
        ownerKnown = true
        await joined(userId, 'By an owner invite')
        return
      }
      if (ownerEmails.length > 0) {
        if (await db.grantInstanceOwnerByEmail(userId, ownerEmails)) {
          cached = null
          await joined(userId, 'Named in INSTANCE_OWNER_EMAIL')
        }
        return
      }
      if (ownerKnown) return
      const claimed = await db.claimInstanceOwner()
      ownerKnown = true
      if (claimed) {
        cached = null
        log.info('The first account on this install became its instance owner')
        await joined(claimed, 'The first account on the install')
      }
    },
    async deleteProblem(userId) {
      if (!enabled) return null
      return (await db.isOnlyInstanceOwner(userId)) ? LAST_INSTANCE_OWNER : null
    },
    async secondStepMissing(user) {
      if (!enabled || user.twoFactorEnabled) return false
      if (!(await get()).requireSecondStep) return false
      const until = withSecondStep.get(user.id)
      if (until !== undefined && until > now()) return false
      if (!(await db.hasSecondStep(user.id))) return true
      if (withSecondStep.size >= SECOND_STEP_CACHE_MAX) withSecondStep.clear()
      withSecondStep.set(user.id, now() + SECOND_STEP_CACHE_MS)
      return false
    },
    auth: {
      secondStepMissing: (user) => rules.secondStepMissing(user),
      async signUpProblem(email, verified) {
        if (!enabled || (verified && isNamedOwner(email))) return null
        const facts = await db.getSignUpFacts(email)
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
        if (!enabled || user.instanceOwner) return null
        const verified = user.emailVerified === true
        if (verified && isNamedOwner(user.email)) return null
        const { allowedDomains } = await get()
        if (allowedDomains.length === 0) return null
        if (!verified) return EMAIL_UNVERIFIED
        if (emailDomainAllowed(user.email, allowedDomains)) return null
        // Invited to own the install: this sign-in makes them an owner.
        return (await db.isInstanceOwnerEmail(user.email)) ? null : DOMAIN_NOT_ALLOWED
      },
      async emailLinkWithheld(email) {
        if (!enabled || isNamedOwner(email)) return false
        const facts = await db.getSignUpFacts(email)
        if (!facts) return false
        // An owner, or someone invited to be one, outside the list still signs in.
        const outside = !emailDomainAllowed(email, facts.allowedDomains)
        if (outside && !facts.isOwner && !facts.ownerInvited) return true
        return signInLinkWithheld(facts)
      },
      async createOrganizationProblem(user) {
        if (!enabled || user.instanceOwner) return null
        return (await get()).orgCreation === 'owners' ? ORG_CREATION_OFF : null
      },
    },
  }
  return rules
}
