import type { SharedWithItem, WorkspaceColour } from '@awaitstep/ir'
import type { ApiSharedItem } from '../../../lib/dashboard-api'
import type { SharedItem } from '../../../types/dashboard/items'

// Shares as the API answers them → the rows the overview's "Shared with" card and the project's shared workflows and functions render.

export function toSharedItem(item: ApiSharedItem): SharedItem {
  return {
    id: item.id,
    name: item.name,
    kind: item.kind,
    version: item.version,
    sharedAt: item.sharedAt,
    sharedBy: item.sharedBy,
    from: item.from,
    usedBy: item.usedBy,
    canOpen: item.canOpen,
    unshare: item.unshare,
  }
}

export type SharedWithCard = Omit<SharedWithItem, 'from'> & {
  from: Omit<SharedWithItem['from'], 'colour'> & { colour: WorkspaceColour }
}

export function toSharedWithItem(item: SharedWithItem): SharedWithCard {
  return { ...item, from: { ...item.from, colour: item.from.colour as WorkspaceColour } }
}
