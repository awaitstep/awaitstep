/** A live place an agent app's grant reaches, by name; no names for one the person can no longer open. */
export interface ConnectedAppPlace {
  kind: 'project' | 'workspace'
  name: string | null
  /** A workspace's project, for "Platform › Ops". */
  projectName: string | null
}

/** An agent app someone connected, as their Connected apps list draws it. */
export interface ConnectedAppRow {
  id: string
  /** The app's own name, or the grant's when the app gave none. */
  appName: string
  level: 'organization' | 'project' | 'workspace'
  organizationName: string
  /** Empty for an organization-level grant: it reaches the whole organization. */
  places: ConnectedAppPlace[]
  /** The grid as stored. */
  permissions: string
  createdAt: string
  expiresAt: string | null
  lastUsedAt: string | null
  /** Every address the app registered for its sign-in to send the browser back to. */
  redirectUris: string[]
}

/** A grant someone disconnected from their own list. */
export interface ConnectedAppRevoked {
  id: string
  organizationId: string
  /** The grant's home place, where its revoke is logged; null above it. */
  projectId: string | null
  workspaceId: string | null
  name: string
  keyHash: string
}

/** Each person's agent apps; `DatabaseAdapter` has each. */
export interface ConnectedAppReads {
  /**
   * The agent apps the person connected, in every organization they still
   * belong to: live ones, and ones that expired in the last `keepExpiredMs`.
   * Newest first.
   */
  listConnectedApps(userId: string, now: string, keepExpiredMs: number): Promise<ConnectedAppRow[]>
  /**
   * Disconnects the person's own agent apps as `listConnectedApps` shows
   * them: the one named, or every one. Answers what it revoked; nothing for
   * an id it doesn't list.
   */
  revokeConnectedApps(
    userId: string,
    id: string | null,
    now: string,
    keepExpiredMs: number,
  ): Promise<ConnectedAppRevoked[]>
}
