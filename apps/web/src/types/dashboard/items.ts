import type { WorkflowSummary } from '../../lib/api-client'
import type { WorkspaceColour } from '../../components/ui/workspace-colour'
import type { RunShownResult } from './runs'
import type { Allowed } from './scope'

/** The API's kinds: `'script'` is what the UI calls a Function. */
export type ItemKind = NonNullable<WorkflowSummary['kind']>

export interface WorkspaceRef {
  id: string
  slug: string
  name: string
  colour: WorkspaceColour
}

export interface Sharing {
  sharedAt: string
  sharedBy: { id: string; name: string }
}

/** A workflow or function on a workspace's Workflows / Functions list. */
export interface WorkspaceItem {
  id: string
  name: string
  kind: ItemKind
  description: string | null
  status: 'deployed' | 'draft'
  /** The deployed version, null for drafts. */
  version: number | null
  /** The last 10 results, oldest first. */
  recentRuns: RunShownResult[]
  lastRun: { result: RunShownResult; at: string } | null
  shared: boolean
}

/** The list's filter pills; "failing" is an item whose latest finished run failed. */
export type ItemFilter = 'all' | 'deployed' | 'draft' | 'failing'

/** How a workspace's Workflows or Functions list opens. */
export interface WorkspaceItemPages {
  items: WorkspaceItem[]
  counts: Record<ItemFilter, number>
  /** Nothing built in the workspace yet, of either kind. */
  empty: boolean
}

/** What was just created or imported: enough to go to it. */
export type CreatedItem = Pick<WorkspaceItem, 'id' | 'name' | 'kind'>

/** An item another workspace shared to the project, as the project or a workspace sees it. */
export interface SharedItem extends Sharing {
  id: string
  name: string
  kind: ItemKind
  version: number | null
  from: WorkspaceRef
  usedBy: WorkspaceRef[]
  /** Whether the viewer can open its workspace: sharing shows what it is, not the item itself. */
  canOpen: boolean
  /** Whether the viewer may unshare it now, and why not (no share rights in its workspace). */
  unshare: Allowed
}

export interface MoveItemsInput {
  itemIds: string[]
  /** Id of the workspace in the same project to move them to. */
  to: string
}

/** New workflow / New function: a draft, "Untitled workflow" unless named. */
export interface NewItemInput {
  kind: ItemKind
  name?: string
  description?: string
}

/** Import: an exported workflow file, read in the browser. */
export interface ImportItemInput {
  fileName: string
  content: string
  /** The kind chosen on import: a file of the other kind is refused. */
  kind: ItemKind
}
