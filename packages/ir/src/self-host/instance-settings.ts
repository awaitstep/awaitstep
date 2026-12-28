// Instance settings of a self-hosted install: the rules its owners set for
// everyone on it. Shared by the API, which enforces them, and the dashboard,
// which shows and edits them.

import type { OssFeature } from '../oss-features.js'
import type { DeployLogging } from '../deploy-logging.js'

export type InstanceSignups = 'open' | 'invited'
export type InstanceOrgCreation = 'anyone' | 'owners'

/** The feature switches an instance owner may flip on the page, in page order. */
export const SELF_HOST_SWITCHES = [
  'playground',
  'connections.apiTokens',
  'docs',
  'landing',
  'agents',
  'assistant',
] as const satisfies readonly OssFeature[]

export type SelfHostSwitch = (typeof SELF_HOST_SWITCHES)[number]

export function isSelfHostSwitch(name: unknown): name is SelfHostSwitch {
  return typeof name === 'string' && (SELF_HOST_SWITCHES as readonly string[]).includes(name)
}

/** What the General tab shows and saves. */
export interface InstanceSettings {
  signups: InstanceSignups
  /** Lowercase domains; empty allows any address. */
  allowedDomains: string[]
  orgCreation: InstanceOrgCreation
  requireSecondStep: boolean
}

/** What the Features tab shows and saves. */
export interface InstanceFeatures {
  /** The switches turned off on the page. */
  disabledFeatures: SelfHostSwitch[]
  /** Whether new audit events are written. Off keeps the ones already there. */
  auditLog: boolean
  /** The node registry an owner chose; null uses the one the install is configured with. */
  registryUrl: string | null
  /** The most nodes a workflow or function may hold; null uses the configured limit. */
  nodeLimit: number | null
}

/** A feature switch held where it is: off by the install's configuration, or on because nothing else would work. */
export interface SwitchLock {
  reason: string
  /** Whether the feature is on while locked. */
  on: boolean
}

/** `GET /api/instance/settings`: the General tab. */
export interface ApiInstanceSettings extends InstanceSettings {
  /** How many instance owners there are, for the Owners tab's count. */
  owners: number
  /** Which ways in the environment turns on; shown, never edited here. */
  signInMethods: { github: boolean; google: boolean; emailLink: boolean }
}

/** `GET /api/instance/features`: the Features tab. */
export interface ApiInstanceFeatures extends InstanceFeatures {
  /** How many instance owners there are, for the Owners tab's count. */
  owners: number
  /** Switches that can't be changed right now: where each one is held, and why. */
  lockedSwitches: Partial<Record<SelfHostSwitch, SwitchLock>>
  /** The registry the install is configured with (`REGISTRY_URL`), used while `registryUrl` is null. */
  defaultRegistryUrl: string
  /** The node limit the install is configured with (`WORKFLOW_NODE_LIMIT`), used while `nodeLimit` is null. */
  defaultNodeLimit: number
}

/**
 * The Platform settings tab: what the Workers this install deploys record when
 * their own deploy settings say nothing.
 */
export interface ApiInstancePlatform {
  cloudflare: {
    logging: DeployLogging
  }
}

/** `PATCH /api/instance/settings`: any setting of either tab, and `setupDone` to finish first-run setup. */
export type InstanceSettingsChange = Partial<InstanceSettings & InstanceFeatures> & {
  setupDone?: true
}

/** An owner on the Owners tab. */
export interface InstanceOwner {
  id: string
  name: string
  email: string
  image: string | null
  /** The viewer's own row. */
  you: boolean
}

/** An address invited to own the install before it had an account. */
export interface InstanceOwnerInvite {
  email: string
  invitedAt: string
  expiresAt: string
}

/** `GET /api/instance/owners`: the Owners tab. */
export interface ApiInstanceOwners {
  owners: InstanceOwner[]
  invites: InstanceOwnerInvite[]
}

/** `POST /api/instance/owners`: the account made an owner, or the address invited (and whether it was emailed). */
export type ApiAddInstanceOwner =
  { owner: InstanceOwner } | { invite: InstanceOwnerInvite; emailed: boolean }

/** `GET /api/ext/instance/me`: whether the signed-in person owns the install. */
export interface ApiInstanceMe {
  owner: boolean
}

/**
 * `GET /api/ext/instance/owner-missing`: whether `INSTANCE_OWNER_EMAIL` is set
 * while no account owns the install yet. Never the address itself.
 */
export interface ApiInstanceOwnerMissing {
  ownerMissing: boolean
}

/** Answers a tab of Instance settings gives anyone else. */
export const OWNERS_ONLY = 'Only instance owners can do this'

/** `GET /api/ext/instance/channel-notice`: whether the dashboard home suggests a default channel. */
export interface ApiInstanceNotice {
  show: boolean
}

/** How long an owner invite stays open. */
export const OWNER_INVITE_TTL_MS = 7 * 24 * 60 * 60 * 1000

/** The rules as `GET /api/instance` → `ext.instance` states them, for pages anyone may open. */
export interface InstancePublicRules {
  signups: InstanceSignups
  orgCreation: InstanceOrgCreation
  requireSecondStep: boolean
  setupDone: boolean
  /** Whether new audit events are written: the Audit log page says so when not. */
  auditLog: boolean
}

/** The public rules in a `GET /api/instance` answer's `ext.instance`, or undefined where there are none. */
export function readInstancePublicRules(info: unknown): InstancePublicRules | undefined {
  const b = info as Partial<Record<keyof InstancePublicRules, unknown>> | null
  if (!b || (b.signups !== 'open' && b.signups !== 'invited')) return undefined
  return {
    signups: b.signups,
    orgCreation: b.orgCreation === 'owners' ? 'owners' : 'anyone',
    requireSecondStep: b.requireSecondStep === true,
    setupDone: b.setupDone === true,
    auditLog: b.auditLog !== false,
  }
}

export const MAX_ALLOWED_DOMAINS = 50

const DOMAIN_PATTERN = /^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/

/** `" @Acme.com "` → `"acme.com"`; null when it is not a domain. */
export function normalizeDomain(input: string): string | null {
  const domain = input.trim().toLowerCase().replace(/^@/, '')
  return DOMAIN_PATTERN.test(domain) ? domain : null
}

/**
 * A list of domains as stored: lowercase, each once, in the order given. An
 * error names the first entry that is not a domain.
 */
export function parseAllowedDomains(input: unknown): { domains: string[] } | { error: string } {
  if (!Array.isArray(input)) return { error: 'Allowed domains are a list' }
  const domains: string[] = []
  for (const entry of input) {
    const domain = typeof entry === 'string' ? normalizeDomain(entry) : null
    if (domain === null) return { error: `"${String(entry)}" is not a domain` }
    if (!domains.includes(domain)) domains.push(domain)
  }
  if (domains.length > MAX_ALLOWED_DOMAINS) {
    return { error: `At most ${MAX_ALLOWED_DOMAINS} domains` }
  }
  return { domains }
}

/** The part of an address after its last `@`, lowercase; empty when there is none. */
export function emailDomain(email: string): string {
  const at = email.lastIndexOf('@')
  return at < 0
    ? ''
    : email
        .slice(at + 1)
        .trim()
        .toLowerCase()
}

/** Whether `email` is at one of `domains` exactly (a subdomain is another domain); an empty list allows any. */
export function emailDomainAllowed(email: string, domains: readonly string[]): boolean {
  return domains.length === 0 || domains.includes(emailDomain(email))
}

export const SIGNUPS_OFF = 'New sign-ups are off on this instance.'
/** Inviting an address the allowed domains leave out. */
export function inviteDomainProblem(email: string): string {
  return `${email} is outside this instance’s allowed email domains`
}

export const DOMAIN_NOT_ALLOWED = 'This instance only allows certain email domains.'
/**
 * A provider handed over an address it hasn't checked, on an instance whose
 * rules go by the address: nothing can rely on it.
 */
export const EMAIL_UNVERIFIED =
  'Your sign-in provider hasn’t verified this email address. Verify it there, or use an email link.'
/**
 * What the sign-in page is sent back with (`?error=<code>`) when a link or a
 * provider sign-in is refused by the instance, and what it says for each.
 */
export const SIGN_IN_REFUSALS = {
  signups_off: SIGNUPS_OFF,
  domain_not_allowed: DOMAIN_NOT_ALLOWED,
  email_unverified: EMAIL_UNVERIFIED,
} as const

/** The `?error=` code of a refusal's message; undefined for any other text. */
export function signInRefusalCode(message: string): keyof typeof SIGN_IN_REFUSALS | undefined {
  const codes = Object.keys(SIGN_IN_REFUSALS) as (keyof typeof SIGN_IN_REFUSALS)[]
  return codes.find((code) => SIGN_IN_REFUSALS[code] === message)
}

/** The message for an `?error=` code the instance sent, or undefined. */
export function signInRefusalMessage(code: string): string | undefined {
  return Object.hasOwn(SIGN_IN_REFUSALS, code)
    ? SIGN_IN_REFUSALS[code as keyof typeof SIGN_IN_REFUSALS]
    : undefined
}

export const ORG_CREATION_OFF = 'Only instance owners can create organizations here.'
export const LAST_INSTANCE_OWNER = 'Make someone else an instance owner first'

/** Why `email` may not create an account, or null. Owners' addresses are checked by the caller. */
export function signUpProblem(
  email: string,
  rules: { signups: InstanceSignups; allowedDomains: readonly string[]; invited: boolean },
): string | null {
  if (!emailDomainAllowed(email, rules.allowedDomains)) return DOMAIN_NOT_ALLOWED
  if (rules.signups === 'invited' && !rules.invited) return SIGNUPS_OFF
  return null
}

/**
 * Whether a sign-in link is quietly not mailed: sign-ups are invite-only and
 * the address has neither an account nor an open invitation, so the link
 * could only ever be refused.
 */
export function signInLinkWithheld(facts: {
  signups: InstanceSignups
  invited: boolean
  hasAccount: boolean
}): boolean {
  return facts.signups === 'invited' && !facts.invited && !facts.hasAccount
}

export const MAX_REGISTRY_URL_LENGTH = 500
export const REGISTRY_URL_INVALID =
  'Enter the registry’s https:// address, without a port, a query, a fragment or a sign-in.'
export const REGISTRY_URL_PRIVATE =
  'That address is on a private network. Use a public https:// address.'

const PRIVATE_SUFFIXES = ['.localhost', '.local', '.internal', '.lan', '.home.arpa', '.intranet']

function isPrivateIpv4(host: string): boolean {
  const parts = host.split('.')
  if (parts.length !== 4 || !parts.every((p) => /^\d{1,3}$/.test(p))) return false
  const [a, b] = parts.map(Number) as [number, number]
  return (
    a === 0 ||
    a === 10 ||
    a === 127 ||
    (a === 100 && b >= 64 && b <= 127) ||
    (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168) ||
    (a === 198 && (b === 18 || b === 19)) ||
    a >= 224
  )
}

/**
 * An owner's node registry address, checked: https, a public host name, no
 * credentials, query or fragment; trailing slashes dropped. The server
 * fetches node templates from it, so an address on the install's own network
 * is refused. (A name that resolves to a private address is not caught here.)
 */
export function parseRegistryUrl(value: string): { url: string } | { error: string } {
  const text = value.trim()
  if (text.length === 0 || text.length > MAX_REGISTRY_URL_LENGTH) {
    return { error: REGISTRY_URL_INVALID }
  }
  let url: URL
  try {
    url = new URL(text)
  } catch {
    return { error: REGISTRY_URL_INVALID }
  }
  // The standard port only: the server fetches from it, so no probing others.
  if (
    url.protocol !== 'https:' ||
    url.port !== '' ||
    url.username ||
    url.password ||
    url.search ||
    url.hash
  ) {
    return { error: REGISTRY_URL_INVALID }
  }
  if (/[?#]/.test(text)) return { error: REGISTRY_URL_INVALID }
  const host = url.hostname.toLowerCase().replace(/\.$/, '')
  if (
    host === 'localhost' ||
    !host.includes('.') ||
    host.startsWith('[') ||
    isPrivateIpv4(host) ||
    PRIVATE_SUFFIXES.some((suffix) => host.endsWith(suffix))
  ) {
    return { error: REGISTRY_URL_PRIVATE }
  }
  const path = url.pathname.replace(/\/+$/, '')
  return { url: `${url.origin}${path}` }
}

/**
 * An instance change in words, for the audit log of every organization:
 * "Audit log: off · Node registry: nodes.acme.com/registry".
 */
export function describeInstanceChange(change: InstanceSettingsChange): string {
  const parts: string[] = []
  if (change.signups) {
    parts.push(`Sign-ups: ${change.signups === 'invited' ? 'invited only' : 'open'}`)
  }
  if (change.allowedDomains) {
    parts.push(
      `Allowed domains: ${change.allowedDomains.length > 0 ? change.allowedDomains.join(', ') : 'any'}`,
    )
  }
  if (change.orgCreation) {
    parts.push(`New organizations: ${change.orgCreation === 'owners' ? 'owners only' : 'anyone'}`)
  }
  if (change.requireSecondStep !== undefined) {
    parts.push(`Second step: ${change.requireSecondStep ? 'required' : 'optional'}`)
  }
  if (change.disabledFeatures) {
    parts.push(
      `Features off: ${change.disabledFeatures.length > 0 ? change.disabledFeatures.join(', ') : 'none'}`,
    )
  }
  if (change.auditLog !== undefined) parts.push(`Audit log: ${change.auditLog ? 'on' : 'off'}`)
  if (change.registryUrl !== undefined) {
    parts.push(
      `Node registry: ${change.registryUrl ? change.registryUrl.replace(/^https:\/\//, '') : 'the configured one'}`,
    )
  }
  if (change.nodeLimit !== undefined) {
    parts.push(`Node limit: ${change.nodeLimit ?? 'the configured one'}`)
  }
  if (change.setupDone) parts.push('First-run setup done')
  return parts.join(' · ')
}

/** An address as another organization's log shows it: "someone at acme.com". */
export function someoneAt(email: string): string {
  const at = email.lastIndexOf('@')
  return at >= 0 ? `someone at ${email.slice(at + 1)}` : 'someone'
}
