// What an access key may do, by level (B3). A key is minted at one level —
// the organization, a project or one workspace — and carries a grid of
// resources × actions from the catalog of that level. The API checks every
// request a key makes against the grid; the dashboard's Create key dialog
// offers exactly the cells the API backs (dashboard IA, O10). Labels and
// hints live in the web; this is the data and the rules.

import {
  ACCESS_REASONS,
  isOrgAdmin,
  type OrgRole,
  type ProjectRole,
  type ScopeLevel,
  type WorkspaceRole,
} from './access.js'

export type KeyLevel = ScopeLevel

export type KeyAction = 'read' | 'write' | 'delete' | 'deploy' | 'run'

export type KeyResource =
  | 'projects'
  | 'members'
  | 'connections'
  | 'resources'
  | 'workspaces'
  | 'workflows'
  | 'runs'
  | 'variables'
  | 'library'
  | 'audit'

/** The actions a key may take, per resource. A missing resource grants nothing. */
export type KeyPermissions = Partial<Record<KeyResource, KeyAction[]>>

export type KeyPreset = 'read' | 'deploy-run' | 'full'

export const KEY_LEVELS: readonly KeyLevel[] = ['organization', 'project', 'workspace']

export const KEY_ACTIONS: readonly KeyAction[] = ['read', 'write', 'delete', 'deploy', 'run']

export interface KeyCatalogEntry {
  id: KeyResource
  /** Valid actions, in `KEY_ACTIONS` order. */
  actions: readonly KeyAction[]
}

const READ_ONLY = ['read'] as const
const READ_WRITE_DELETE = ['read', 'write', 'delete'] as const

/**
 * The cells each level offers — only those the API backs today. Members
 * are read-only for keys (people are a person's decision); a workspace key
 * sets its own workspace's variables (B4); an organization key may read
 * the audit log (B7); project and workspace keys may read and change the
 * Library's items, publishing included (a publish is a write).
 */
export const KEY_CATALOG: Record<KeyLevel, readonly KeyCatalogEntry[]> = {
  organization: [
    { id: 'projects', actions: READ_WRITE_DELETE },
    { id: 'members', actions: READ_ONLY },
    { id: 'connections', actions: READ_WRITE_DELETE },
    { id: 'resources', actions: READ_WRITE_DELETE },
    { id: 'audit', actions: READ_ONLY },
  ],
  project: [
    { id: 'workspaces', actions: READ_WRITE_DELETE },
    { id: 'workflows', actions: KEY_ACTIONS },
    { id: 'runs', actions: READ_ONLY },
    { id: 'variables', actions: READ_WRITE_DELETE },
    { id: 'library', actions: READ_WRITE_DELETE },
    { id: 'members', actions: READ_ONLY },
  ],
  workspace: [
    { id: 'workflows', actions: KEY_ACTIONS },
    { id: 'runs', actions: READ_ONLY },
    { id: 'variables', actions: READ_WRITE_DELETE },
    { id: 'library', actions: READ_WRITE_DELETE },
  ],
}

/** Organization keys never touch workflows, so "Deploy & run" is not offered there. */
export const KEY_PRESETS: Record<KeyLevel, readonly KeyPreset[]> = {
  organization: ['read', 'full'],
  project: ['read', 'deploy-run', 'full'],
  workspace: ['read', 'deploy-run', 'full'],
}

function presetGrants(preset: KeyPreset, resource: KeyCatalogEntry, action: KeyAction): boolean {
  switch (preset) {
    case 'read':
      return action === 'read'
    case 'full':
      return true
    case 'deploy-run':
      return (
        action === 'read' ||
        (resource.id === 'workflows' && (action === 'deploy' || action === 'run'))
      )
  }
}

export function presetPermissions(level: KeyLevel, preset: KeyPreset): KeyPermissions {
  const permissions: KeyPermissions = {}
  for (const resource of KEY_CATALOG[level]) {
    const actions = resource.actions.filter((action) => presetGrants(preset, resource, action))
    if (actions.length > 0) permissions[resource.id] = actions
  }
  return permissions
}

/** Keeps only the cells valid at `level`, in catalog order, dropping empty resources. */
export function normalisePermissions(level: KeyLevel, value: KeyPermissions): KeyPermissions {
  const permissions: KeyPermissions = {}
  for (const resource of KEY_CATALOG[level]) {
    const granted = value[resource.id] ?? []
    const actions = resource.actions.filter((action) => granted.includes(action))
    if (actions.length > 0) permissions[resource.id] = actions
  }
  return permissions
}

/** Whether two grids grant the same at `level`, whatever order they were written in. */
export function samePermissions(level: KeyLevel, a: KeyPermissions, b: KeyPermissions): boolean {
  return (
    JSON.stringify(normalisePermissions(level, a)) ===
    JSON.stringify(normalisePermissions(level, b))
  )
}

/** The roles a person holds at the place an agent grant is addressed to. */
export interface GrantRoles {
  orgRole: OrgRole | null
  projectRole: ProjectRole | null
  workspaceRole: WorkspaceRole | null
}

export type GrantCeiling =
  { allowed: true; ceiling: KeyPermissions } | { allowed: false; reason: string }

// What an editor's own role lets them do in a project or a workspace: build,
// deploy, run and delete workflows, read runs and variables, and keep the
// library. Settings, people and variables' values are the admins'.
const EDITOR_CEILING: Record<'project' | 'workspace', KeyPermissions> = {
  project: {
    workspaces: ['read'],
    workflows: ['read', 'write', 'delete', 'deploy', 'run'],
    runs: ['read'],
    variables: ['read'],
    library: ['read', 'write', 'delete'],
    members: ['read'],
  },
  workspace: {
    workflows: ['read', 'write', 'delete', 'deploy', 'run'],
    runs: ['read'],
    variables: ['read'],
    library: ['read', 'write', 'delete'],
  },
}

// What a workspace viewer may hand an agent: reading what they can open.
// Not variables, and not runs started: an agent of theirs only reads.
const VIEWER_CEILING: KeyPermissions = {
  workflows: ['read'],
  runs: ['read'],
  library: ['read'],
}

/**
 * The most an agent app may be granted at `level` by someone holding
 * `roles` there: everything for the place's admins, an editor's own reach
 * for editors (a project member edits every workspace in it), and reading
 * for a workspace's viewers. Each request is still checked against the
 * person's role at the time; this keeps a grant from holding cells the role
 * could never use.
 */
export function agentGrantCeiling(level: KeyLevel, roles: GrantRoles): GrantCeiling {
  const full = presetPermissions(level, 'full')
  if (level === 'organization') {
    return isOrgAdmin(roles.orgRole)
      ? { allowed: true, ceiling: full }
      : { allowed: false, reason: ACCESS_REASONS.orgAdmins }
  }
  const role = level === 'project' ? roles.projectRole : roles.workspaceRole
  if (role === 'admin') return { allowed: true, ceiling: full }
  if (role === 'member' || role === 'editor') {
    return { allowed: true, ceiling: EDITOR_CEILING[level] }
  }
  if (role === 'viewer') return { allowed: true, ceiling: VIEWER_CEILING }
  return { allowed: false, reason: ACCESS_REASONS.needsEditor }
}

/** Cells `value` holds above `ceiling`, as "workflows: deploy": a grant with any is refused. */
export function grantsAboveCeiling(ceiling: KeyPermissions, value: KeyPermissions): string[] {
  return Object.entries(value).flatMap(([resource, actions]) =>
    (actions ?? [])
      .filter((action) => !hasGrant(ceiling, resource as KeyResource, action))
      .map((action) => `${resource}: ${action}`),
  )
}

/** `value` with every cell above `ceiling` dropped: a preset as far as a role reaches. */
export function capToCeiling(ceiling: KeyPermissions, value: KeyPermissions): KeyPermissions {
  const capped: KeyPermissions = {}
  for (const [resource, actions] of Object.entries(value) as [KeyResource, KeyAction[]][]) {
    const kept = actions.filter((action) => hasGrant(ceiling, resource, action))
    if (kept.length > 0) capped[resource] = kept
  }
  return capped
}

/**
 * The preset `value` is once each is capped at `ceiling`, or `custom`: for
 * someone whose role caps what they may give, Full access is everything
 * their role allows.
 */
export function matchCappedPreset(
  level: KeyLevel,
  ceiling: KeyPermissions,
  value: KeyPermissions,
): KeyPreset | 'custom' {
  const match = KEY_PRESETS[level].find((preset) =>
    samePermissions(level, value, capToCeiling(ceiling, presetPermissions(level, preset))),
  )
  return match ?? 'custom'
}

/**
 * The presets worth offering someone capped at `ceiling`: each that still
 * gives something and differs from every earlier one once capped. A
 * workspace viewer's Deploy & run and Full access are both Read only.
 */
export function cappedPresets(level: KeyLevel, ceiling: KeyPermissions): KeyPreset[] {
  return KEY_PRESETS[level].filter((preset) => {
    const capped = capToCeiling(ceiling, presetPermissions(level, preset))
    return (
      Object.keys(normalisePermissions(level, capped)).length > 0 &&
      matchCappedPreset(level, ceiling, capped) === preset
    )
  })
}

/** The preset `value` is exactly, or `custom` when it matches none. */
export function matchPreset(level: KeyLevel, value: KeyPermissions): KeyPreset | 'custom' {
  const match = KEY_PRESETS[level].find((preset) =>
    samePermissions(level, value, presetPermissions(level, preset)),
  )
  return match ?? 'custom'
}

export function hasGrant(value: KeyPermissions, resource: KeyResource, action: KeyAction): boolean {
  return value[resource]?.includes(action) ?? false
}

/** `value` with one cell flipped, still in catalog order. */
export function toggleGrant(
  level: KeyLevel,
  value: KeyPermissions,
  resource: KeyResource,
  action: KeyAction,
): KeyPermissions {
  const granted = value[resource] ?? []
  const next = granted.includes(action) ? granted.filter((a) => a !== action) : [...granted, action]
  return normalisePermissions(level, { ...value, [resource]: next })
}

export function countGrants(level: KeyLevel, value: KeyPermissions): number {
  return Object.values(normalisePermissions(level, value)).reduce(
    (sum, actions) => sum + actions.length,
    0,
  )
}

/**
 * Grants `value` holds that `level` does not offer ("workflows: deploy" on
 * an organization key). A key with any is refused.
 */
export function grantsOutsideLevel(level: KeyLevel, value: KeyPermissions): string[] {
  const offered = new Map(KEY_CATALOG[level].map((r) => [r.id, r.actions]))
  return Object.entries(value).flatMap(([resource, actions]) =>
    (actions ?? [])
      .filter((action) => !offered.get(resource as KeyResource)?.includes(action))
      .map((action) => `${resource}: ${action}`),
  )
}

/** Whether a key at `level` holding `permissions` may take `action` on `resource`: the API's check. */
export function keyMay(
  level: KeyLevel,
  permissions: KeyPermissions,
  resource: KeyResource,
  action: KeyAction,
): boolean {
  const offered = KEY_CATALOG[level].find((r) => r.id === resource)
  if (!offered || !offered.actions.includes(action)) return false
  return hasGrant(permissions, resource, action)
}

/** Whether `resource` is offered at `level` at all: a refusal names the level when not. */
export function resourceAtLevel(level: KeyLevel, resource: KeyResource): boolean {
  return KEY_CATALOG[level].some((r) => r.id === resource)
}

/** A key's level, stored on the row: which catalog it is checked by and which scope set it carries. */
export function keyLevelOf(row: { level: KeyLevel }): KeyLevel {
  return row.level
}

// Every resource some level offers: read off the catalog, so a new cell is
// never refused here by a list kept by hand.
const RESOURCES = new Set<string>(
  Object.values(KEY_CATALOG).flatMap((entries) => entries.map((entry) => entry.id)),
)
const ACTIONS = new Set<string>(KEY_ACTIONS)

/**
 * A stored grid read back: a JSON string or an object of resource →
 * actions. Null when it is not that shape — an unknown resource or action,
 * a non-array — so a tampered or stale row grants nothing.
 */
export function parseKeyPermissions(value: unknown): KeyPermissions | null {
  let parsed: unknown = value
  if (typeof value === 'string') {
    try {
      parsed = JSON.parse(value)
    } catch {
      return null
    }
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null
  const permissions: KeyPermissions = {}
  for (const [resource, actions] of Object.entries(parsed as Record<string, unknown>)) {
    if (!RESOURCES.has(resource) || !Array.isArray(actions)) return null
    if (!actions.every((a) => typeof a === 'string' && ACTIONS.has(a))) return null
    permissions[resource as KeyResource] = actions as KeyAction[]
  }
  return permissions
}

/**
 * The coarse scopes a grid amounts to — `read` always, `write` for any
 * write or delete, `deploy` for any deploy or run — for the `scopes` column
 * older keys were checked by, kept filled until the Phase-2 cleanup drops it.
 */
export function keyScopesOf(
  level: KeyLevel,
  value: KeyPermissions,
): ('read' | 'write' | 'deploy')[] {
  const actions = new Set(Object.values(normalisePermissions(level, value)).flat())
  const scopes: ('read' | 'write' | 'deploy')[] = ['read']
  if (actions.has('write') || actions.has('delete')) scopes.push('write')
  if (actions.has('deploy') || actions.has('run')) scopes.push('deploy')
  return scopes
}
