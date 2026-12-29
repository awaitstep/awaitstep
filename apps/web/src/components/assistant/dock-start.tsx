import { useState } from 'react'
import type { AssistantStatus } from '@awaitstep/ir'
import { useCreateFirstProject } from '../../data/dashboard/projects'
import { failureLine } from '../../lib/action-toast'
import { forgetMessage, messageKey } from '../../lib/assistant/kept-message'
import { cannotSend } from '../../lib/assistant/words'
import type { WorkspaceSlugs } from '../../lib/dashboard-paths'
import { useAssistantDockStore } from '../../stores/assistant-dock-store'
import { useAssistantStore } from '../../stores/assistant-store'
import { AnswerRow } from './answer-row'
import { CantSendNotice } from './cant-send'
import { PersonSaid } from './chat-turn'
import { FirstQuestion } from './first-question'
import { PanelScroll } from './panel-frame'
import { QuestionBox } from './question-box'
import { useDraft } from './use-draft'
import { WorkBubble } from './work-steps'

/** What was typed shows as said already. */
const SENT = { text: '', change: () => {}, picked: [], pick: () => {} }

/**
 * The chat in an organization with no project: the first message makes one, which the model names by it.
 * Once that is read there is somewhere to build, and `DockChat` goes on with it.
 */
export function DockStart({ org, status }: { org: string; status: AssistantStatus }) {
  const project = useCreateFirstProject(org)
  const draftKey = messageKey(org)
  const draft = useDraft(draftKey)
  const [sending, setSending] = useState(false)
  const [error, setError] = useState<unknown>(null)

  async function handleSend() {
    const text = draft.text.trim()
    if (!text || sending) return
    setSending(true)
    setError(null)
    let place: WorkspaceSlugs
    try {
      place = await project.create(text)
    } catch (failure) {
      setError(failure)
      // Made meanwhile, by someone else or in another tab: it shows once read.
      await project.settle()
      setSending(false)
      return
    }
    forgetMessage(draftKey, text)
    void useAssistantStore
      .getState()
      .send({ place, chatId: null, text }, (chatId) =>
        useAssistantDockStore.getState().hold(org, chatId),
      )
    await project.settle()
    setSending(false)
  }

  const reason = cannotSend(status)
  if (reason && !sending) return <CantSendNotice org={org} status={status} reason={reason} />
  return (
    <>
      {sending ? (
        <PanelScroll>
          <div className="flex flex-col gap-4">
            <PersonSaid text={draft.text.trim()} note={null} />
            <AnswerRow mood="work" bubble>
              <WorkBubble line="Creating your project" />
            </AnswerRow>
          </div>
        </PanelScroll>
      ) : (
        <FirstQuestion />
      )}
      <div className="flex shrink-0 flex-col gap-2 p-4 pt-2">
        {error !== null && (
          <p role="alert" className="px-1 text-xs text-status-error">
            {failureLine(error, 'Couldn’t send it. Try again.')}
          </p>
        )}
        <QuestionBox
          org={org}
          status={status}
          draft={sending ? SENT : draft}
          busy={sending}
          onSend={handleSend}
          placeholder="Create a Store project that reminds customers who haven’t paid after 3 days"
        />
      </div>
    </>
  )
}
