// What a project's and a workspace's own pages read
// (`/projects/:id/page/…`, `/workspaces/:id/page/…`): one shape per section.

/** Project settings → General, beside what the scope names. */
export interface ProjectGeneral {
  description: string | null
  updatedAt: string
  /** Over the workspaces the viewer can open. */
  workspaces: number
  workflows: number
}

/** The slug a project answers to now. */
export interface ProjectAddress {
  slug: string
}

/** The delete confirmation's list. */
export interface ProjectRemoval {
  workspaces: string[]
}

/** A project with nothing built in it yet. */
export interface ProjectWelcome {
  /** One of its Cloudflare accounts has a token that works and hasn't expired. */
  cloudflareConnected: boolean
  /** Org variables it inherits: those it doesn't set itself. */
  orgVariables: number
  projectVariables: number
  hasTeammates: boolean
}

/** "Also gets": what a new workspace of the project starts with. */
export interface NewWorkspaceInherits {
  admins: number
  projectKeys: number
  variables: number
}

/** Workspace settings → General, beside what the scope names. */
export interface WorkspaceGeneral {
  description: string | null
  workflows: number
  functions: number
}

/** A workspace with nothing built in it yet: what it already has. */
export interface WorkspaceWelcome {
  projectAdmins: { count: number; first: { id: string; name: string; image: string | null }[] }
  projectKeys: number
  variables: number
  shared: {
    count: number
    first: { id: string; name: string; from: { name: string; colour: string } }[]
  }
}

export interface WorkspaceItemListRow {
  id: string
  name: string
  description: string | null
  deployed: boolean
  /** The newest live deploy's version number; null while nothing is live. */
  version: number | null
  shared: boolean
  /** The last ten finished runs' statuses, newest first. */
  recentRuns: string[]
  lastRunAt: string | null
}

/** Move workflows: where they can go. */
export interface MoveTargets {
  targets: { id: string; slug: string; name: string }[]
  /** No other workspace of the project is open to the viewer. */
  onlyWorkspace: boolean
}

export interface MoveItem {
  id: string
  name: string
  kind: 'workflow' | 'script'
  deployed: boolean
  version: number | null
  shared: boolean
}

/** Move workflows: what can go, both kinds, a page at a time. */
export interface MoveItemList {
  data: MoveItem[]
  nextCursor: string | null
  /** With the first page only. */
  total: number | null
}

/** A workspace's Workflows or Functions list, a page at a time. */
export interface WorkspaceItemList {
  data: WorkspaceItemListRow[]
  nextCursor: string | null
  /** How many each filter shows; with the first page only. */
  counts: { all: number; deployed: number; draft: number; failing: number } | null
  /** Nothing built in the workspace yet, of either kind. */
  empty: boolean
}

/** A card under "Shared with Sales": another workspace's workflow or function. */
export interface SharedWithItem {
  id: string
  name: string
  kind: 'workflow' | 'script'
  /** The deployed version; null for a draft. */
  version: number | null
  from: { slug: string; name: string; colour: string }
  /** Whether the viewer can open its workspace. */
  canOpen: boolean
}
