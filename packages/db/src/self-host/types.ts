// The rows of a self-hosted install's own tables (Instance settings).

/**
 * What a deployed Worker records, in the five switches an owner sets. Null in
 * the settings row uses the provider's built-in default.
 */
export interface InstanceDeployLoggingRow {
  logs: boolean
  traces: boolean
  keepLogs: boolean
  keepTraces: boolean
  invocationLogs: boolean
}

/** A self-hosted install's rules as the settings row holds them. */
export interface InstanceSettingsRow {
  signups: 'open' | 'invited'
  /** Lowercase domains; empty allows any address. */
  allowedDomains: string[]
  orgCreation: 'anyone' | 'owners'
  requireSecondStep: boolean
  /** Feature switches turned off on the Instance settings page. */
  disabledFeatures: string[]
  /** Whether new audit events are written. */
  auditLog: boolean
  /** The node registry an owner chose, or null for the configured one. */
  registryUrl: string | null
  /** What a deployed Worker records by default, or null for the built-in default. */
  cloudflareObservability: InstanceDeployLoggingRow | null
  /** The node limit an owner set, or null for the configured one. */
  nodeLimit: number | null
  /** When the first-run instance setup was saved or skipped, or null. */
  setupAt: string | null
}

/** The rules with whether anyone owns the install yet. */
export interface InstanceRulesRow extends InstanceSettingsRow {
  hasOwner: boolean
}

/** What decides whether an address may create an account. */
export interface SignUpFactsRow {
  signups: 'open' | 'invited'
  allowedDomains: string[]
  /** An open, unexpired invitation waits for the address. */
  invited: boolean
  /** An open invitation to be an instance owner waits for the address (also counted in `invited`). */
  ownerInvited: boolean
  /** An account with the address exists already. */
  hasAccount: boolean
  /** That account is an instance owner. */
  isOwner: boolean
}

/** The fields an owner may change; `setupDone` stamps the first-run setup once. */
export interface InstanceSettingsPatch {
  signups?: 'open' | 'invited'
  allowedDomains?: string[]
  orgCreation?: 'anyone' | 'owners'
  requireSecondStep?: boolean
  disabledFeatures?: string[]
  auditLog?: boolean
  /** Null goes back to the configured registry. */
  registryUrl?: string | null
  /** Null goes back to the built-in logging default. */
  cloudflareObservability?: InstanceDeployLoggingRow | null
  /** Null goes back to the configured node limit. */
  nodeLimit?: number | null
  setupDone?: boolean
}

/** An address invited to own the install before it had an account. */
export interface InstanceOwnerInviteRow {
  email: string
  createdAt: string
  expiresAt: string
}

/** The Owners tab: who owns the install, and who is invited to. */
export interface InstanceOwnersRows {
  owners: InstanceOwnerRow[]
  invites: InstanceOwnerInviteRow[]
}

/** An instance owner as the Owners tab lists them. */
export interface InstanceOwnerRow {
  id: string
  name: string
  email: string
  image: string | null
}
