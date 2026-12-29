import { safeRedirectPath } from '../../lib/auth-redirect'
import type { ProjectSlugs } from '../../lib/dashboard-paths'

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
  /** The project they just started, as `org/project`: Steppy's welcome is about it. */
  project?: string
}

// The router matches paths in any case, so /Welcome is this page too.
function isWelcomePath(path: string): boolean {
  return /^\/welcome(?:[/?#]|$)/i.test(path)
}

const STARTED_PROJECT = /^([a-z0-9-]+)\/([a-z0-9-]+)$/

/** The project a `project` param names. */
export function startedProject(value: unknown): ProjectSlugs | undefined {
  const [, org, project] = (typeof value === 'string' && STARTED_PROJECT.exec(value)) || []
  return org && project ? { org, project } : undefined
}

export function startedProjectParam({ org, project }: ProjectSlugs): string {
  return `${org}/${project}`
}

/** Steppy's welcome to the project just started: the last of the first-run screens. */
export function steppyPath(slugs: ProjectSlugs): string {
  return `${WELCOME_PATH}?project=${startedProjectParam(slugs)}`
}

function isSteppyPath(path: string): boolean {
  const prefix = `${WELCOME_PATH}?project=`
  return path.startsWith(prefix) && startedProject(path.slice(prefix.length)) !== undefined
}

/**
 * An app path to go on to, or undefined: never another site, and of /welcome
 * only Steppy's screen, which another of its screens can come before.
 */
export function safeNext(value: unknown): string | undefined {
  const path = safeRedirectPath(value)
  return path && (!isWelcomePath(path) || isSteppyPath(path)) ? path : undefined
}

/** Keeps only /welcome's own params. */
export function validateWelcomeSearch(search: Record<string, unknown>): WelcomeSearch {
  const project = startedProject(search.project)
  return {
    next: safeNext(search.next),
    ...(project && { project: startedProjectParam(project) }),
  }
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
 * screens, once; then the install's first-run setup for its owner; then
 * Steppy, about the project just started; else on to where the person was
 * heading.
 */
export function welcomeScreen(
  user: { onboardedAt?: string | null },
  needs: WelcomeNeeds = {},
  started?: ProjectSlugs,
): 'security' | 'account' | 'setup' | 'steppy' | 'leave' {
  if (needs.secondStep) return 'security'
  if (!user.onboardedAt) return 'account'
  // Steppy's address is only reached past the setup, whatever a copy of its answer still says.
  if (started) return 'steppy'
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
