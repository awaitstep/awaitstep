import { useMemo } from 'react'
import { useFeatureOn } from '../../lib/feature-switches'
import { orgPath, projectPagePath, type ProjectSlugs } from '../../lib/dashboard-paths'
import { findIntegrationsPage, useEnabledExtensions } from '../../extensions/registry'
import type { WebExtension } from '../../extensions/types'
import { useAccountConnecting } from './account-connecting'

/** Where a new Cloudflare account is connected, from an account picker. */
export type ConnectAccountLink =
  | {
      kind: 'link'
      href: string
      /** The page's name: "Connections", or "Integrations" on Cloud. */
      label: string
    }
  /** Only org owners and admins connect accounts there: the viewer is told to ask one. */
  | { kind: 'ask'; label: string }

/** What decides where the link goes. */
export interface ConnectAccountLinkContext {
  extensions: readonly WebExtension[]
  /** `connections.ui` is on. */
  connectionsOn: boolean
  /** The instance connects accounts of their own (`connections.ownAccounts`). */
  ownAccountsOn: boolean
  /** The viewer is an owner or admin of the org. */
  orgManager: boolean
}

/**
 * Where the viewer connects an account the picker doesn't list yet.
 * - Integrations, when an enabled extension draws it (Cloud's): only org
 *   managers can connect there, so anyone else is told to ask one.
 * - Else, while `connections.ui` is on: the org's Connections page for an
 *   org manager; the project's for a project admin, who can connect an
 *   account of the project's own there.
 * - Else nowhere (null).
 * An instance that connects no accounts of its own has nowhere to send them.
 */
export function connectAccountLink(
  slugs: ProjectSlugs,
  { extensions, connectionsOn, ownAccountsOn, orgManager }: ConnectAccountLinkContext,
): ConnectAccountLink | null {
  if (!ownAccountsOn) return null
  if (findIntegrationsPage(extensions)) {
    return orgManager
      ? { kind: 'link', href: orgPath(slugs.org, 'integrations'), label: 'Integrations' }
      : { kind: 'ask', label: 'Integrations' }
  }
  if (!connectionsOn) return null
  return orgManager
    ? { kind: 'link', href: orgPath(slugs.org, 'connections'), label: 'Connections' }
    : {
        kind: 'link',
        href: projectPagePath(slugs, 'connections'),
        label: 'project’s Connections',
      }
}

/** `connectAccountLink` for the instance's enabled extensions and feature switches. */
export function useConnectAccountLink(
  slugs: ProjectSlugs,
  orgManager: boolean,
): ConnectAccountLink | null {
  const extensions = useEnabledExtensions()
  const connectionsOn = useFeatureOn('connections.ui')
  const ownAccountsOn = useAccountConnecting().connect
  const { org, project } = slugs
  return useMemo(
    () =>
      connectAccountLink(
        { org, project },
        { extensions, connectionsOn, ownAccountsOn, orgManager },
      ),
    [org, project, extensions, connectionsOn, ownAccountsOn, orgManager],
  )
}
