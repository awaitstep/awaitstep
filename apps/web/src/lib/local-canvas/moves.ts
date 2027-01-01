/** A node moved from one place to another: what Undo move and Redo move step through. */
export interface NodeMove {
  id: string
  from: { x: number; y: number }
  to: { x: number; y: number }
}

/** What Undo and Redo step through: moves, and whatever else a page records beside them. */
export interface History<T> {
  past: T[]
  future: T[]
}

export type MoveHistory = History<NodeMove>

export const NO_MOVES: History<never> = { past: [], future: [] }

/** A new move ends what could be redone. */
export function moved<T>(history: History<T>, move: T): History<T> {
  return { past: [...history.past, move], future: [] }
}

/** The move Undo takes back, and the history after it; null with nothing to undo. */
export function undone<T>(history: History<T>): { move: T; history: History<T> } | null {
  const move = history.past.at(-1)
  if (move === undefined) return null
  return { move, history: { past: history.past.slice(0, -1), future: [move, ...history.future] } }
}

/** The move Redo makes again, and the history after it; null with nothing to redo. */
export function redone<T>(history: History<T>): { move: T; history: History<T> } | null {
  const [move, ...future] = history.future
  if (move === undefined) return null
  return { move, history: { past: [...history.past, move], future } }
}

export interface Place {
  x: number
  y: number
}

/**
 * The moved nodes Save would write: those the page holds at a place of its own
 * and the workflow still has. A node the files dropped is no longer anything
 * to save, however it was moved before.
 */
export function unsavedMoves(
  held: Readonly<Record<string, Place>>,
  nodeIds: readonly string[],
): [string, Place][] {
  const present = new Set(nodeIds)
  return Object.entries(held).filter(([id]) => present.has(id))
}

/**
 * What the page still holds after a save: a node written where it still is has
 * been let go; one that failed, or was moved again meanwhile, stays held.
 */
export function afterSave(
  held: Readonly<Record<string, Place>>,
  sent: readonly [string, Place][],
  written: readonly string[],
): Record<string, Place> {
  const done = new Map(sent.filter(([id]) => written.includes(id)))
  return Object.fromEntries(
    Object.entries(held).filter(([id, at]) => {
      const to = done.get(id)
      return !(to && to.x === at.x && to.y === at.y)
    }),
  )
}
