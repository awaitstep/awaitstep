import { useState } from 'react'
import type { ChatState } from './use-chat'

function kept(name: string | undefined): string {
  if (!name || typeof sessionStorage === 'undefined') return ''
  return sessionStorage.getItem(name) ?? ''
}

/** The message being typed. With a `keep` name it survives a reload, until it was taken. */
export function useDraft(keep?: string) {
  const [text, setText] = useState(() => kept(keep))

  function change(next: string) {
    setText(next)
    if (keep) sessionStorage.setItem(keep, next)
  }

  async function send(chat: ChatState) {
    const message = text.trim()
    if (!message || chat.working) return
    setText('')
    const sent = await chat.send(message)
    // Typed on meanwhile: both stay.
    if (sent === 'held') setText((typed) => (typed ? `${message}\n\n${typed}` : message))
    if (sent === 'taken' && keep) sessionStorage.removeItem(keep)
  }

  return { text, change, send }
}
