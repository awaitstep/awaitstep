import { safeRedirectPath } from '../../lib/auth-redirect'

// The first-run screens at /welcome, as data: a new account sees them once,
// before the dashboard. The stepper and the page both read this list.

export const WELCOME_PATH = '/welcome'

export const ONBOARDING_STEPS = [
  { id: 'you', label: 'You' },
  { id: 'security', label: 'Security' },
  { id: 'invitations', label: 'Invitations' },
] as const

export type OnboardingStepId = (typeof ONBOARDING_STEPS)[number]['id']

/**
 * A screen of /welcome: a step of the stepper, or `instance` — the install's
 * first-run setup, which its owner sees once after their own account's steps.
 */
export type WelcomeStepId = OnboardingStepId | 'instance'

/** The screen a `?step=` names; anything else is the first. */
export function parseStep(value: unknown): WelcomeStepId {
  if (value === 'instance') return 'instance'
  return ONBOARDING_STEPS.find((step) => step.id === value)?.id ?? 'you'
}

/** What the install still asks of this person before the dashboard. */
export interface WelcomeNeeds {
  /** The instance requires a second step and they have none. */
  secondStep?: boolean
  /** They own the install and its first-run setup isn't done. */
  instanceSetup?: boolean
}

export interface WelcomeSearch {
  step?: WelcomeStepId
  /** The app path the person was heading to before the screens took over. */
  next?: string
}

// The router matches paths in any case, so /Welcome is this page too.
function isWelcomePath(path: string): boolean {
  return /^\/welcome(?:[/?#]|$)/i.test(path)
}

/** An app path to go on to, or undefined: never another site, never /welcome itself. */
export function safeNext(value: unknown): string | undefined {
  const path = safeRedirectPath(value)
  return path && !isWelcomePath(path) ? path : undefined
}

/** Keeps only /welcome's own params. */
export function validateWelcomeSearch(search: Record<string, unknown>): WelcomeSearch {
  const step = parseStep(search.step)
  return { step: step === 'you' ? undefined : step, next: safeNext(search.next) }
}

/**
 * Where the signed-in layout sends a page load: /welcome (remembering the
 * page asked for) while the account hasn't been through the screens, then
 * while the install asks for a second step or its owner's first-run setup;
 * else nowhere. Bare /dashboard is where the screens end anyway, so it isn't remembered.
 */
export function welcomeGate(
  user: { onboardedAt?: string | null },
  location: { pathname: string; href: string },
  needs: WelcomeNeeds = {},
): WelcomeSearch | null {
  if (isWelcomePath(location.pathname)) return null
  const next = location.href === '/dashboard' ? undefined : safeNext(location.href)
  const onward = next ? { next } : {}
  if (!user.onboardedAt) return onward
  if (needs.secondStep) return { step: 'security', ...onward }
  if (needs.instanceSetup) return { step: 'instance', ...onward }
  return null
}

/**
 * The screen /welcome shows. Until the account is through: the name, then
 * Security once there is a name (leaving Security marks it through). After:
 * Security again if the install requires a second step they don't have, the
 * invitations step, the install's first-run setup for its owner, else on to
 * where the person was heading.
 */
export function welcomeScreen(
  user: { onboardedAt?: string | null; name?: string | null },
  step: WelcomeStepId,
  needs: WelcomeNeeds = {},
): WelcomeStepId | 'leave' {
  if (!user.onboardedAt) {
    return step === 'security' && (user.name?.trim() ?? '') !== '' ? 'security' : 'you'
  }
  if (needs.secondStep) return 'security'
  if (step === 'invitations') return 'invitations'
  return step === 'instance' && needs.instanceSetup ? 'instance' : 'leave'
}

/**
 * Where a welcome screen goes on to: the owner's first-run instance setup if
 * it is still to do, else where the person was heading.
 */
export function afterAccountSteps(next: string | undefined, needs: WelcomeNeeds): string {
  if (!needs.instanceSetup) return afterWelcome(next)
  const onward = safeNext(next)
  return `${WELCOME_PATH}?step=instance${onward ? `&next=${encodeURIComponent(onward)}` : ''}`
}

/** Where the screens end when nothing more specific is known. */
export function afterWelcome(next: string | undefined): string {
  return safeNext(next) ?? '/dashboard'
}
