import { useEffect } from 'react'
import { itemPath } from '../../lib/dashboard-paths'
import { useGoTo } from '../navigation/router-shell-link'
import type { ChatState } from './use-chat'

/** Once a chat outside the editor makes a workflow, that opens there, with the chat beside it. */
export function useOpenBuilt({ live, chat, fresh, chatId, place }: ChatState, onOpen?: () => void) {
  const goTo = useGoTo()
  const about = live?.built ?? (fresh ? chat?.workflow : null)
  const built = about ? itemPath({ ...about, org: place.org }, about) : null

  useEffect(() => {
    if (!built || !chatId) return
    goTo(`${built}?${new URLSearchParams({ chat: chatId })}`)
    onOpen?.()
  }, [built, chatId])
}
