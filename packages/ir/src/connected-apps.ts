import type { KeyLevel, KeyPermissions } from './key-permissions.js'

/** How long an expired agent app stays on its person's list, marked Expired, before it drops off. */
export const CONNECTED_APP_KEEP_EXPIRED_MS = 30 * 24 * 60 * 60 * 1000

/** An agent app someone connected, on their own Connected apps list. */
export interface ConnectedApp {
  id: string
  appName: string
  level: KeyLevel
  organizationName: string
  /**
   * The live projects and workspaces it reaches; empty when it reaches the
   * whole organization. A place the person can no longer open comes without names.
   */
  places: { kind: 'project' | 'workspace'; name: string | null; projectName: string | null }[]
  permissions: KeyPermissions
  createdAt: string
  expiresAt: string | null
  lastUsedAt: string | null
  /** Every address the app registered for its sign-in to return the browser to: it may use any. */
  redirectUris: string[]
}
