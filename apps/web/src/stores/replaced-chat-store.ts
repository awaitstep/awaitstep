import { create } from 'zustand'
import { createJSONStorage, persist } from 'zustand/middleware'
import { browserStorage } from './ssr-safe-storage'

interface ReplacedChatState {
  /** By `replacedKey`: the chat a new one was started from, deleted once that has its first message. */
  replaced: Record<string, string>
  leave: (key: string, chatId: string) => void
  forget: (key: string) => void
}

/** A workflow has one chat for a person, and so has the button over the pages. */
export function replacedKey(org: string, workflowId: string | undefined): string {
  return `${org}/${workflowId ?? ''}`
}

export const useReplacedChatStore = create<ReplacedChatState>()(
  persist(
    (set) => ({
      replaced: {},
      leave: (key, chatId) => set((s) => ({ replaced: { ...s.replaced, [key]: chatId } })),
      forget: (key) =>
        set((s) => {
          const { [key]: _gone, ...replaced } = s.replaced
          return { replaced }
        }),
    }),
    { name: 'awaitstep-replaced-chats', storage: createJSONStorage(() => browserStorage()) },
  ),
)
