import { useState } from 'react'
import type { AssistantCodePiece, AssistantMention } from '@awaitstep/ir'
import { mentionsIn, mentionText } from '../../lib/assistant/mentions'
import type { Sent } from '../../stores/assistant-store'
import type { ChatState } from './use-chat'

function kept(name: string | undefined): string {
  if (!name || typeof sessionStorage === 'undefined') return ''
  return sessionStorage.getItem(name) ?? ''
}

const pickedKey = (keep: string) => `${keep}:picked`

/** Where a new chat's first message is kept while it is typed. */
export function firstMessageKey(org: string): string {
  return `awaitstep-first-message:${org}`
}

export interface Draft {
  text: string
  change: (text: string) => void
  /** What was picked for its "@" and "#" names, those taken out again included. */
  picked: readonly AssistantMention[]
  pick: (mention: AssistantMention) => void
  /** Sends it, with the code it is about. */
  send: (chat: ChatState, code?: AssistantCodePiece[]) => Promise<Sent>
}

/** The message being typed. With a `keep` name it survives a reload, until it was taken. */
export function useDraft(keep?: string): Draft {
  const [text, setText] = useState(() => kept(keep))
  const [picked, setPicked] = useState<AssistantMention[]>(
    () => JSON.parse(kept(keep && pickedKey(keep)) || '[]') as AssistantMention[],
  )

  function change(next: string) {
    setText(next)
    if (keep) sessionStorage.setItem(keep, next)
  }

  function pick(mention: AssistantMention) {
    // The words can't tell two of one name apart: the one picked last counts.
    const others = picked.filter((other) => mentionText(other) !== mentionText(mention))
    const next = [...others, mention]
    setPicked(next)
    if (keep) sessionStorage.setItem(pickedKey(keep), JSON.stringify(next))
  }

  async function send(chat: ChatState, code: AssistantCodePiece[] = []): Promise<Sent> {
    const message = text.trim()
    if (!message || chat.working) return 'held'
    setText('')
    const mentions = mentionsIn(message, picked)
    const sent = await chat.send(message, { mentions, code }, () => {
      // Not what was typed since.
      if (keep && kept(keep).trim() === message) {
        sessionStorage.removeItem(keep)
        sessionStorage.removeItem(pickedKey(keep))
      }
    })
    // Typed on meanwhile: both stay.
    if (sent === 'held') setText((typed) => (typed ? `${message}\n\n${typed}` : message))
    return sent
  }

  return { text, change, picked, pick, send }
}
