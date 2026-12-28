import { useState } from 'react'
import type { AssistantCodePiece, AssistantMention } from '@awaitstep/ir'
import { keepMessage, readMessage, type KeptMessage } from '../../lib/assistant/kept-message'
import { mentionsIn, mentionText } from '../../lib/assistant/mentions'
import { useAssistantStore, type Sent } from '../../stores/assistant-store'
import type { ChatState } from './use-chat'

export interface Draft {
  text: string
  change: (text: string) => void
  /** What was picked for its "@" and "#" names, those taken out again included. */
  picked: readonly AssistantMention[]
  pick: (mention: AssistantMention) => void
  /** Sends it, with the code it is about. */
  send: (chat: ChatState, code?: AssistantCodePiece[]) => Promise<Sent>
}

/** What was typed there before, unless the chat already shows it as not sent. */
function begun(key: string): KeptMessage {
  const kept = readMessage(key)
  const refused = Object.values(useAssistantStore.getState().refused)
  const shown = refused.some(({ input }) => input.text === kept.text.trim())
  return shown ? { text: '', picked: [] } : kept
}

/** The message being typed, kept under `key` (`messageKey`) until it was taken: see `useChat`. */
export function useDraft(key: string): Draft {
  const [{ text, picked }, setMessage] = useState(() => begun(key))

  function change(next: string) {
    // A name may have been picked just before.
    setMessage((now) => ({ ...now, text: next }))
    keepMessage(key, { ...readMessage(key), text: next })
  }

  function pick(mention: AssistantMention) {
    // The words can't tell two of one name apart: the one picked last counts.
    const others = picked.filter((other) => mentionText(other) !== mentionText(mention))
    setMessage((now) => ({ ...now, picked: [...others, mention] }))
    keepMessage(key, { ...readMessage(key), picked: [...others, mention] })
  }

  async function send(chat: ChatState, code: AssistantCodePiece[] = []): Promise<Sent> {
    const message = text.trim()
    if (!message || chat.working) return 'held'
    setMessage((now) => ({ ...now, text: '' }))
    const sent = await chat.send(message, { mentions: mentionsIn(message, picked), code })
    // Typed on meanwhile: both stay.
    if (sent === 'held') {
      setMessage((now) => ({ ...now, text: now.text ? `${message}\n\n${now.text}` : message }))
    }
    return sent
  }

  return { text, change, picked, pick, send }
}
