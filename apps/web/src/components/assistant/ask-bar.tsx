import { useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { Sparkles } from 'lucide-react'
import { assistantStatusQuery } from '../../data/dashboard/assistant-chats'
import { useHasAssistant } from '../../data/dashboard/inbox'
import { buildPlacesQuery } from '../../data/dashboard/pickers'
import { useOnPage } from '../../hooks/use-on-page'
import { orgPath, type WorkspaceSlugs } from '../../lib/dashboard-paths'
import { useFeatureOn } from '../../lib/feature-switches'
import { useAssistantStore } from '../../stores/assistant-store'
import { useGoTo } from '../navigation/router-shell-link'
import { whereOptions } from './build-where'
import { MessageBox } from './message-box'
import { firstMessageKey, useDraft } from './use-draft'

const QUESTION = 'What are you building today?'

/**
 * The first question on the Projects page. With a model and one place to
 * build it sends at once; else the Assistant's page asks for the rest, with
 * the message in its box.
 */
export function AskBar({ org }: { org: string }) {
  const goTo = useGoTo()
  const client = useQueryClient()
  const draftKey = firstMessageKey(org)
  const draft = useDraft(draftKey)
  const hasAssistant = useHasAssistant(org)
  const on = useFeatureOn('assistant')
  const [sending, setSending] = useState(false)
  const onPage = useOnPage()

  if (!on || !hasAssistant) return null

  /** Null when there is something left to choose, or it can't be told. */
  async function onlyPlace(): Promise<WorkspaceSlugs | null> {
    const [status, { places }] = await Promise.all([
      client.fetchQuery(assistantStatusQuery(org)),
      client.fetchQuery(buildPlacesQuery(org)),
    ])
    const options = whereOptions(org, places)
    return status.provider && !status.off && options.length === 1 ? options[0]!.place : null
  }

  function open(chat?: string) {
    const path = orgPath(org, 'assistant')
    if (onPage.current) goTo(chat ? `${path}?${new URLSearchParams({ chat })}` : path)
  }

  async function handleSend() {
    if (sending) return
    const text = draft.text.trim()
    setSending(true)
    const place = await onlyPlace().catch(() => null)
    if (!place || !onPage.current) {
      open()
      return
    }
    const sent = await useAssistantStore
      .getState()
      .send({ place, chatId: null, text }, (chatId) => {
        sessionStorage.removeItem(draftKey)
        open(chatId)
      })
    if (sent === 'taken') return
    // The Assistant's page says why, and keeps the message.
    if (sent === 'refused') sessionStorage.removeItem(draftKey)
    open()
  }

  return (
    <div className="w-full max-w-[680px]">
      <MessageBox
        value={draft.text}
        onChange={draft.change}
        onSend={handleSend}
        busy={sending}
        icon={Sparkles}
        label={QUESTION}
        placeholder={QUESTION}
      />
    </div>
  )
}
