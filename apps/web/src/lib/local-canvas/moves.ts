/** A node moved from one place to another: what Undo move and Redo move step through. */
export interface NodeMove {
  id: string
  from: { x: number; y: number }
  to: { x: number; y: number }
}

export interface MoveHistory {
  past: NodeMove[]
  future: NodeMove[]
}

export const NO_MOVES: MoveHistory = { past: [], future: [] }

/** A new move ends what could be redone. */
export function moved(history: MoveHistory, move: NodeMove): MoveHistory {
  return { past: [...history.past, move], future: [] }
}

/** The move Undo takes back, and the history after it; null with nothing to undo. */
export function undone(history: MoveHistory): { move: NodeMove; history: MoveHistory } | null {
  const move = history.past.at(-1)
  if (!move) return null
  return { move, history: { past: history.past.slice(0, -1), future: [move, ...history.future] } }
}

/** The move Redo makes again, and the history after it; null with nothing to redo. */
export function redone(history: MoveHistory): { move: NodeMove; history: MoveHistory } | null {
  const [move, ...future] = history.future
  if (!move) return null
  return { move, history: { past: [...history.past, move], future } }
}
