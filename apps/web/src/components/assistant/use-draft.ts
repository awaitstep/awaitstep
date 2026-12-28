import { useState } from 'react'
import type { ChatState } from './use-chat'

function kept(name: string | undefined): string {
  if (!name || typeof sessionStorage === 'undefined') return ''
  return sessionStorage.getItem(name) ?? ''
}

/** Where a project's first message is kept while it is typed; an organization's, before it has one. */
export function firstMessageKey(org: string, project?: string): string {
  return `awaitstep-first-message:${project ? `${org}/${project}` : org}`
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
    const sent = await chat.send(message, undefined, () => {
      // Not what was typed since.
      if (keep && kept(keep).trim() === message) sessionStorage.removeItem(keep)
    })
    // Typed on meanwhile: both stay.
    if (sent === 'held') setText((typed) => (typed ? `${message}\n\n${typed}` : message))
  }

  return { text, change, send }
}
