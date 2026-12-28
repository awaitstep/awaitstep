import { safeRedirectPath } from '../../lib/auth-redirect'

// The first-run screens at /welcome: a new account sees them once, before the
// dashboard. Which one shows follows from the account and what the install
// asks, so the address only remembers where the person was heading.

export const WELCOME_PATH = '/welcome'

/** What the install still asks of this person before the dashboard. */
export interface WelcomeNeeds {
  /** An extension requires a second step and they have none. */
  secondStep?: boolean
  /** An extension's first-run screen is still to do for them. */
  setup?: boolean
}

export interface WelcomeSearch {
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
  return { next: safeNext(search.next) }
}

/**
 * Where the signed-in layout sends a page load: /welcome (remembering the
 * page asked for) while one of its screens is still to do, else nowhere.
 * Bare /dashboard is where the screens end anyway, so it isn't remembered.
 */
export function welcomeGate(
  user: { onboardedAt?: string | null },
  location: { pathname: string; href: string },
  needs: WelcomeNeeds = {},
): WelcomeSearch | null {
  if (isWelcomePath(location.pathname)) return null
  if (welcomeScreen(user, needs) === 'leave') return null
  const next = location.href === '/dashboard' ? undefined : safeNext(location.href)
  return next ? { next } : {}
}

/**
 * The screen /welcome shows: the second step an install requires, before
 * anything else (the API refuses the rest without it); then the account's own
 * screens, once; then the install's first-run setup for its owner; else on to
 * where the person was heading.
 */
export function welcomeScreen(
  user: { onboardedAt?: string | null },
  needs: WelcomeNeeds = {},
): 'security' | 'account' | 'setup' | 'leave' {
  if (needs.secondStep) return 'security'
  if (!user.onboardedAt) return 'account'
  return needs.setup ? 'setup' : 'leave'
}

/** Where the account's screens go on to: an extension's first-run screen if it is still to do, else `path`. */
export function afterAccountSteps(path: string, needs: WelcomeNeeds): string {
  return needs.setup ? `${WELCOME_PATH}?next=${encodeURIComponent(path)}` : path
}

/** Where the screens end when nothing more specific is known. */
export function afterWelcome(next: string | undefined): string {
  return safeNext(next) ?? '/dashboard'
}

/** "Ama’s organization", until the person types their own. */
export function suggestedOrganizationName(name: string): string {
  const first = name.trim().split(/\s+/)[0] ?? ''
  return first === '' ? '' : `${first}’s organization`
}
