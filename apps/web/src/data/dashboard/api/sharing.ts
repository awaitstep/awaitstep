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
