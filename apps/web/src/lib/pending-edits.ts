/**
 * Fields that wait before writing what was typed (a debounced input or code
 * editor) hold their pending write here, so a save shortcut pressed while
 * typing writes it first. The toolbar's Save needs none of this: clicking it
 * blurs the field, which writes it.
 */
const pending = new Set<() => void>()

/** Holds a field's pending write until it is flushed or released. */
export function holdPendingEdit(flush: () => void): void {
  pending.add(flush)
}

/** Drops a held write: it ran on its own, or the field went away. */
export function releasePendingEdit(flush: () => void): void {
  pending.delete(flush)
}

/** Writes every held edit now. Called before a save shortcut reads the store. */
export function flushPendingEdits(): void {
  for (const flush of [...pending]) {
    pending.delete(flush)
    flush()
  }
}
