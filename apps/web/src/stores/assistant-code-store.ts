import { create } from 'zustand'
import type { AssistantCodePiece } from '@awaitstep/ir'
import { isSamePiece, withPiece } from '../lib/assistant/code-pieces'

interface AssistantCodeState {
  /** By workflow: the code its next message goes with. */
  pieces: Record<string, AssistantCodePiece[]>
  /** Counts what was added, for the message box to take the keyboard. */
  added: number
  add: (workflowId: string, piece: AssistantCodePiece) => void
  remove: (workflowId: string, piece: AssistantCodePiece) => void
  /** Takes them for a message that goes. */
  take: (workflowId: string) => AssistantCodePiece[]
  /** That message stayed: they come back, before what was added since. */
  putBack: (workflowId: string, taken: readonly AssistantCodePiece[]) => void
}

/** Code the person picked to ask about, kept outside the chat: it may still have to open. */
export const useAssistantCodeStore = create<AssistantCodeState>()((set, get) => {
  const change = (
    workflowId: string,
    next: (pieces: AssistantCodePiece[]) => AssistantCodePiece[],
  ) => set((s) => ({ pieces: { ...s.pieces, [workflowId]: next(s.pieces[workflowId] ?? []) } }))

  return {
    pieces: {},
    added: 0,
    add: (workflowId, piece) => {
      change(workflowId, (pieces) => withPiece(pieces, piece))
      set((s) => ({ added: s.added + 1 }))
    },
    remove: (workflowId, piece) =>
      change(workflowId, (pieces) => pieces.filter((other) => !isSamePiece(other, piece))),
    take: (workflowId) => {
      const taken = get().pieces[workflowId] ?? []
      if (taken.length > 0) change(workflowId, () => [])
      return taken
    },
    putBack: (workflowId, taken) => {
      if (taken.length === 0) return
      change(workflowId, (since) => since.reduce(withPiece, [...taken]))
    },
  }
})
