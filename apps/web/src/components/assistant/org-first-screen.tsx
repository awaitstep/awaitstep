import { useEffect, useRef, useState } from 'react'
import type { AssistantStatus } from '@awaitstep/ir'
import { useCreateFirstProject } from '../../data/dashboard/projects'
import { failureLine } from '../../lib/action-toast'
import { ApiError } from '../../lib/api-client'
import {
  orgPath,
  projectWorkspacesPath,
  withNewDialog,
  type WorkspaceSlugs,
} from '../../lib/dashboard-paths'
import { useAssistantStore } from '../../stores/assistant-store'
import { useGoTo } from '../navigation/router-shell-link'
import { Button } from '../ui/button'
import { PageBody } from '../shell/page-intro'
import { ShellLink } from '../ui/shell-link'
import { FirstQuestion } from './first-question'
import { firstMessageKey, useDraft } from './use-draft'

/**
 * The home of an organization with no project: the same question a new
 * project asks. The first message makes the project, and goes on there.
 */
export function OrgFirstScreen({ org, status }: { org: string; status: AssistantStatus }) {
  const goTo = useGoTo()
  const project = useCreateFirstProject(org)
  const draftKey = firstMessageKey(org)
  const draft = useDraft(draftKey)
  const [sending, setSending] = useState(false)
  const [error, setError] = useState<unknown>(null)
  const onPage = useRef(true)
  useEffect(() => {
    onPage.current = true
    return () => {
      onPage.current = false
    }
  }, [])

  function open(slugs: { org: string; project: string }, chat?: string) {
    const path = projectWorkspacesPath(slugs)
    if (onPage.current) goTo(chat ? `${path}?${new URLSearchParams({ chat })}` : path)
    void project.settle()
  }

  async function handleSend() {
    const text = draft.text.trim()
    if (!text || sending) return
    setSending(true)
    setError(null)
    let place: WorkspaceSlugs
    try {
      place = await project.create()
    } catch (failure) {
      setSending(false)
      setError(failure)
      // Made meanwhile, by someone else or in another tab: the page shows it now.
      if (failure instanceof ApiError && failure.status === 409) void project.settle()
      return
    }
    sessionStorage.removeItem(draftKey)
    const sent = await useAssistantStore
      .getState()
      .send({ place, chatId: null, text }, (chatId) => open(place, chatId))
    // The project's own page says why, and keeps the message.
    if (sent !== 'taken') open(place)
  }

  return (
    <PageBody>
      <FirstQuestion org={org} status={status} draft={draft} busy={sending} onSend={handleSend}>
        {error !== null && (
          <p role="alert" className="text-center text-sm text-status-error">
            {failureLine(error, 'Couldn’t send it. Try again.')}
          </p>
        )}
        <Button asChild variant="ghost" className="self-center text-muted-foreground">
          <ShellLink href={withNewDialog(orgPath(org), 'project')}>
            Create an empty project
          </ShellLink>
        </Button>
      </FirstQuestion>
    </PageBody>
  )
}
