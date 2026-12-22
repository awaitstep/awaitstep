import { actionToast } from '../../lib/action-toast'

export function announceCopy(count: number) {
  actionToast.success(count === 1 ? 'Node copied' : `${count} nodes copied`)
}

/** One duplicate shows for itself. */
export function announceDuplicate(newIds: readonly string[]) {
  if (newIds.length > 1) actionToast.success(`Duplicated ${newIds.length} nodes`)
}

export function announcePaste(newIds: readonly string[]) {
  if (newIds.length === 0) return
  actionToast.success(newIds.length === 1 ? 'Node pasted' : `${newIds.length} nodes pasted`)
}
