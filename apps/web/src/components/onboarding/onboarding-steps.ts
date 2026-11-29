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

/** The step a `?step=` names; anything else is the first. */
export function parseStep(value: unknown): OnboardingStepId {
  return ONBOARDING_STEPS.find((step) => step.id === value)?.id ?? 'you'
}

export interface WelcomeSearch {
  step?: OnboardingStepId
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
 * page asked for) while the account hasn't been through the screens, else
 * nowhere. Bare /dashboard is where the screens end anyway, so it isn't remembered.
 */
export function welcomeGate(
  user: { onboardedAt?: string | null },
  location: { pathname: string; href: string },
): WelcomeSearch | null {
  if (user.onboardedAt || isWelcomePath(location.pathname)) return null
  const next = location.href === '/dashboard' ? undefined : safeNext(location.href)
  return next ? { next } : {}
}

/**
 * The screen /welcome shows. Until the account is through: the name, then
 * Security once there is a name (leaving Security marks it through). After:
 * only the invitations step, else on to where the person was heading.
 */
export function welcomeScreen(
  user: { onboardedAt?: string | null; name?: string | null },
  step: OnboardingStepId,
): OnboardingStepId | 'leave' {
  if (user.onboardedAt) return step === 'invitations' ? 'invitations' : 'leave'
  return step === 'security' && (user.name?.trim() ?? '') !== '' ? 'security' : 'you'
}

/** Where the screens end when nothing more specific is known. */
export function afterWelcome(next: string | undefined): string {
  return safeNext(next) ?? '/dashboard'
}
