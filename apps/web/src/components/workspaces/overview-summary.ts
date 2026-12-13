import type { ItemKind } from '../../types/dashboard/items'
import type { WorkspaceRun } from '../../types/dashboard/runs'

// The workspace Overview's (`WsOverview`) sentences.

export interface AttentionItem {
  item: { id: string; name: string; kind: ItemKind }
  /** The latest failed run, with where it stopped and why. */
  run: WorkspaceRun | null
  /** Failures among the last ten runs. */
  failures: number
  total: number
}

/** "Lead enrichment failed at "Fetch company"". */
export function attentionTitle(entry: AttentionItem): string {
  const step = entry.run?.failure?.step
  return step ? `${entry.item.name} failed at “${step}”` : `${entry.item.name} failed`
}

/** "3 of the last 10 runs failed · CRM returned 429". */
export function attentionDetail(entry: AttentionItem): string {
  const count = `${entry.failures} of the last ${entry.total} runs failed`
  const reason = entry.run?.failure?.message
  return reason ? `${count} · ${reason}` : count
}

/** "Lead enrichment · used by IT". */
export function sharedOutLabel(item: { name: string; usedBy?: { name: string }[] }): string {
  if (!item.usedBy || item.usedBy.length === 0) return item.name
  return `${item.name} · used by ${item.usedBy.map((w) => w.name).join(', ')}`
}
