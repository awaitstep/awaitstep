import { create } from 'zustand'
import { createJSONStorage, persist } from 'zustand/middleware'
import { browserStorage } from './ssr-safe-storage'

interface AssistantViewState {
  /** The chat stands beside the workflow, not over its corner. */
  side: boolean
  move: () => void
}

/** Where the Assistant's chat sits in the editor, as this browser last had it. */
export const useAssistantViewStore = create<AssistantViewState>()(
  persist(
    (set) => ({
      side: false,
      move: () => set((s) => ({ side: !s.side })),
    }),
    { name: 'awaitstep-assistant-view', storage: createJSONStorage(() => browserStorage()) },
  ),
)
