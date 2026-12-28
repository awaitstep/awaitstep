import { create } from 'zustand'
import { createJSONStorage, persist } from 'zustand/middleware'
import { browserStorage } from './ssr-safe-storage'

interface AssistantDockState {
  /** The organization the rest is of: another one starts closed. */
  org: string | null
  open: boolean
  /** The chat it shows; null for a new one. */
  chatId: string | null
  show: (org: string, chatId: string | null) => void
  /** The chat it shows from here on, open or not. */
  hold: (org: string, chatId: string | null) => void
  close: () => void
}

/** The Assistant's chat over the dashboard's pages. It stays as it is from page to page; a reload closes it. */
export const useAssistantDockStore = create<AssistantDockState>()(
  persist(
    (set) => ({
      org: null,
      open: false,
      chatId: null,
      show: (org, chatId) => set({ org, chatId, open: true }),
      hold: (org, chatId) => set({ org, chatId }),
      close: () => set({ open: false }),
    }),
    {
      name: 'awaitstep-assistant-chat',
      storage: createJSONStorage(() => browserStorage()),
      // Nothing else leads back to a chat without a workflow.
      partialize: ({ org, chatId }) => ({ org, chatId }),
    },
  ),
)
