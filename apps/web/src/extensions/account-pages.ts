import type { FramedExtensionPage } from '../components/navigation/dashboard-page'
import { accountExtensionPath } from '../lib/dashboard-paths'
import { extensionPageKey, normalizeExtensionPath } from './registry'
import type { ComponentType } from 'react'
import type {
  AccountExtensionPage,
  ExtensionSession,
  SignInChallengeProps,
  WebExtension,
  WebExtensionSlots,
} from './types'

export interface ResolvedAccountPage {
  extension: WebExtension
  page: AccountExtensionPage
}

/**
 * The account page `/ext/<id>/<path>` names: an enabled extension's page of
 * exactly that path. Anything else — a `.`/`..`/backslash segment included —
 * is no page.
 */
export function resolveAccountPage(
  enabled: readonly WebExtension[],
  splat: string | undefined,
): ResolvedAccountPage | null {
  const [id, ...rest] = (splat ?? '').split('/')
  const segments = rest.filter(Boolean)
  if (segments.some((s) => s === '.' || s === '..' || s.includes('\\'))) return null
  const extension = enabled.find((candidate) => candidate.id === id)
  const path = segments.join('/')
  const page = extension?.accountPages?.find((p) => normalizeExtensionPath(p.path) === path)
  return extension && page ? { extension, page } : null
}

/** What the frame names a resolved account page by. */
export function framedAccountPage(
  resolved: ResolvedAccountPage | null,
): FramedExtensionPage | undefined {
  if (!resolved) return undefined
  return {
    key: extensionPageKey(resolved.extension.id, resolved.page.path),
    title: resolved.page.title,
  }
}

export interface AccountMenuLink {
  key: string
  label: string
  href: string
  icon: NonNullable<WebExtensionSlots['account.menu']>[number]['icon']
}

/** The enabled extensions' account-menu links that their own session shows. */
export function accountMenuLinks(
  enabled: readonly WebExtension[],
  sessions: Readonly<Record<string, ExtensionSession>>,
): AccountMenuLink[] {
  return enabled.flatMap((extension) =>
    (extension.slots?.['account.menu'] ?? [])
      .filter((link) => link.shown?.(sessions[extension.id]) ?? true)
      .map((link) => ({
        key: extensionPageKey(extension.id, link.path),
        label: link.label,
        href: accountExtensionPath(extension.id, link.path),
        icon: link.icon,
      })),
  )
}

/**
 * Every installed extension's words for the sign-in refusals it can cause,
 * by code. Read on the signed-out sign-in page, which knows no session; an
 * extension that is off never redirects with its codes.
 */
export function extensionRefusals(installed: readonly WebExtension[]): Record<string, string> {
  return Object.assign(
    {},
    ...installed.map((extension) => extension.slots?.['auth.refusals'] ?? {}),
  )
}

/** The enabled extensions' notices above the audit log. */
export function auditNotices(
  enabled: readonly WebExtension[],
): { id: string; Notice: NonNullable<WebExtensionSlots['audit.notice']> }[] {
  return enabled.flatMap((extension) => {
    const Notice = extension.slots?.['audit.notice']
    return Notice ? [{ id: extension.id, Notice }] : []
  })
}

/** The enabled extensions' notices above the dashboard's page content. */
export function appNotices(
  enabled: readonly WebExtension[],
): { id: string; Notice: NonNullable<WebExtensionSlots['app.notice']> }[] {
  return enabled.flatMap((extension) => {
    const Notice = extension.slots?.['app.notice']
    return Notice ? [{ id: extension.id, Notice }] : []
  })
}

/** The enabled extensions' notices above an organization's home page. */
export function homeNotices(
  enabled: readonly WebExtension[],
): { id: string; Notice: NonNullable<WebExtensionSlots['home.notice']> }[] {
  return enabled.flatMap((extension) => {
    const Notice = extension.slots?.['home.notice']
    return Notice ? [{ id: extension.id, Notice }] : []
  })
}

/** Whether any enabled extension's sign-in hook says new accounts come by invitation only. */
export function inviteOnly(
  enabled: readonly WebExtension[],
  ext: Readonly<Record<string, unknown>>,
): boolean {
  return enabled.some((extension) => {
    try {
      return extension.signIn?.(ext[extension.id]).inviteOnly === true
    } catch {
      return false
    }
  })
}

/** The id of the first enabled extension that draws the sign-in page's challenge, or null. */
export function signInChallengeId(enabled: readonly WebExtension[]): string | null {
  return enabled.find((extension) => extension.slots?.['auth.challenge'])?.id ?? null
}

/** The challenge the extension of that id draws; none for an id no installed extension has. */
export function signInChallengeOf(
  installed: readonly WebExtension[],
  id: string | null,
): ComponentType<SignInChallengeProps> | undefined {
  if (id === null) return undefined
  return installed.find((extension) => extension.id === id)?.slots?.['auth.challenge']
}
