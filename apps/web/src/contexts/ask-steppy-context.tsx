import { createContext, useContext } from 'react'
import type { AssistantCodePiece } from '@awaitstep/ir'

/** A place in the open code, as the editor knows it. */
export type AskedCode = Pick<AssistantCodePiece, 'path' | 'lines' | 'text'>

const AskSteppyContext = createContext<((code: AskedCode) => void) | null>(null)

/** Around code that can be asked about; null where the viewer has no chat to ask in. */
export const AskSteppyProvider = AskSteppyContext.Provider

/** Opens the chat with the code in its message box; null where there is none. */
export function useAskSteppy() {
  return useContext(AskSteppyContext)
}
