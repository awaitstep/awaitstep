import type { KeyTableRow } from '@awaitstep/ir'
import type { WorkspaceRef } from './items'
import type { LevelSlugs } from './scope'

// Dashboard types for multi-scope ("bundle") access keys. The level, resources,
// actions and presets are @awaitstep/ir's (the catalog the API checks keys
// against).

import type { KeyPermissions } from '@awaitstep/ir'

export type { KeyAction, KeyLevel, KeyPermissions, KeyPreset, KeyResource } from '@awaitstep/ir'

/** A row of an access keys table. The secret itself is shown once, at creation. */
export interface ApiKey extends Omit<KeyTableRow, 'keyPrefix' | 'keySuffix' | 'createdByName'> {
  /** "ask_Kq3VtR8m…a71d": enough to recognise the key, never enough to use it. */
  prefix: string
  createdByName: string
}

/** An access keys table as far as it is loaded. */
export interface KeyTableData {
  keys: ApiKey[]
  /** All the table's keys, and those not past their expiry. */
  total: number
  active: number
}

/** Live keys of one workspace, on the project's access keys page. */
export interface WorkspaceKeyCount {
  workspace: WorkspaceRef
  count: number
}

/** A period from now that the "Expires" menu offers, or `never`. */
export type KeyExpiryPreset = '1h' | '12h' | '1d' | '7d' | '30d' | 'never'

/** When a new key stops working: a preset period from now, or a picked date and time. */
export type KeyExpiry = KeyExpiryPreset | { at: Date }

/**
 * Create an access key: where it reaches, for how long, and what it may do. At the
 * organization a project-level key may name several `projectIds`; at a project
 * a workspace-level key may name several `workspaceIds`; otherwise the set is
 * the one addressed place.
 */
export interface NewKeyInput extends LevelSlugs {
  name: string
  expires: KeyExpiry
  permissions: KeyPermissions
  /** A project-level key's projects, when minted at the organization. */
  projectIds?: string[]
  /** A workspace-level key's workspaces, when minted at a project. */
  workspaceIds?: string[]
}

/** What an edit changes of a key as it was shown; what is left out stays. */
export interface KeyEditInput {
  key: ApiKey
  expires?: KeyExpiry
  permissions?: KeyPermissions
}

/** A key as it was shown, to give a new secret; its expiry stays when left out. */
export type KeyRegenerateInput = Omit<KeyEditInput, 'permissions'>

/** A created key: what it is, and the secret, shown this once and never stored. */
export interface CreatedKey {
  key: Pick<ApiKey, 'name' | 'level' | 'permissions'>
  secret: string
}
