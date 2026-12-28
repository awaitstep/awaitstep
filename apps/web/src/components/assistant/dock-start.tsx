import { useState } from 'react'
import type { AssistantStatus } from '@awaitstep/ir'
import { useCreateFirstProject } from '../../data/dashboard/projects'
import { failureLine } from '../../lib/action-toast'
import type { WorkspaceSlugs } from '../../lib/dashboard-paths'
import { useAssistantDockStore } from '../../stores/assistant-dock-store'
import { useAssistantStore } from '../../stores/assistant-store'
import { FirstQuestion } from './first-question'
import { QuestionBox } from './question-box'
import { firstMessageKey, useDraft } from './use-draft'

/**
 * The chat in an organization with no project: the first message makes one.
 * Once that is read there is somewhere to build, and `DockChat` goes on with it.
 */
export function DockStart({ org, status }: { org: string; status: AssistantStatus }) {
  const project = useCreateFirstProject(org)
  const draftKey = firstMessageKey(org)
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
      place = await project.create()
    } catch (failure) {
      setError(failure)
      // Made meanwhile, by someone else or in another tab: it shows once read.
      await project.settle()
      setSending(false)
      return
    }
    sessionStorage.removeItem(draftKey)
    void useAssistantStore
      .getState()
      .send({ place, chatId: null, text }, (chatId) =>
        useAssistantDockStore.getState().hold(org, chatId),
      )
    await project.settle()
    setSending(false)
  }

  return (
    <>
      <FirstQuestion />
      <div className="flex shrink-0 flex-col gap-2 p-4 pt-2">
        {error !== null && (
          <p role="alert" className="px-1 text-xs text-status-error">
            {failureLine(error, 'Couldn’t send it. Try again.')}
          </p>
        )}
        <QuestionBox org={org} status={status} draft={draft} busy={sending} onSend={handleSend} />
      </div>
    </>
  )
}
