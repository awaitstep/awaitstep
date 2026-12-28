import { useState } from 'react'
import { History, Sparkles } from 'lucide-react'
import type { AssistantChatItem, AssistantStatus, BuildPlace } from '@awaitstep/ir'
import { useAssistantChat, useAssistantStatus } from '../../data/dashboard/assistant-chats'
import { useBuildPlaces } from '../../data/dashboard/pickers'
import { itemPath } from '../../lib/dashboard-paths'
import { useAssistantStore } from '../../stores/assistant-store'
import { recentProjects, recentWorkspaces, rememberWorkspace } from '../navigation/scope-memory'
import { TopBarContent } from '../navigation/top-bar-slot'
import { useGoTo } from '../navigation/router-shell-link'
import { useOrgScope } from '../org-settings/use-org-scope'
import { PageBody } from '../shell/page-intro'
import { Button } from '../ui/button'
import { EmptyState } from '../ui/empty-state'
import { Select } from '../ui/select'
import { SidePanel } from '../ui/side-panel'
import { Bone, LoadingRegion } from '../ui/skeletons'
import { WorkspaceLoadError } from '../workspaces/workspace-load-error'
import { AskScreen } from './ask-screen'
import { lastUsed, whereOptions } from './build-where'
import { ChatHistory } from './chat-history'
import { OldChat } from './old-chat'
import { OrgFirstScreen } from './org-first-screen'
import { firstMessageKey } from './use-draft'

interface AssistantPageProps {
  org: string
  /** `?chat=`: a chat that is about no workflow yet. */
  chatId: string | null
  onChatChange: (chatId: string | null) => void
}

/** `/{org}/assistant`: the question, for any project the viewer builds in, and their chats. */
export function AssistantPage({ org, chatId, onChatChange }: AssistantPageProps) {
  const scope = useOrgScope(org)
  const status = useAssistantStatus(org)
  const places = useBuildPlaces(org)

  if (!scope) return null
  const failed = [status, places].find((read) => read.error && !read.data)

  function handleRetry() {
    void failed?.refetch()
  }

  if (failed) {
    return (
      <PageBody>
        <WorkspaceLoadError
          what="the Assistant"
          error={failed.error}
          onRetry={handleRetry}
          retrying={failed.isFetching}
        />
      </PageBody>
    )
  }
  if (!status.data || !places.data) {
    return (
      <PageBody>
        <PageLoading />
      </PageBody>
    )
  }
  if (status.data.off) {
    return (
      <PageBody>
        <EmptyState
          icon={Sparkles}
          title="The Assistant is off"
          description={`Nobody in ${scope.org.name} can open it.`}
          headingLevel={1}
        />
      </PageBody>
    )
  }
  const { places: buildable, hasProjects } = places.data
  let page
  if (chatId !== null || buildable.length > 0) {
    page = (
      <PageBody>
        <AskAnywhere
          org={org}
          status={status.data}
          places={buildable}
          chatId={chatId}
          onChat={onChatChange}
        />
      </PageBody>
    )
  } else if (hasProjects) {
    page = (
      <PageBody>
        <EmptyState
          icon={Sparkles}
          title="You can’t build workflows yet"
          description="Ask an admin for the Editor role in a workspace."
          headingLevel={1}
        />
      </PageBody>
    )
  } else {
    page = <OrgFirstScreen org={org} status={status.data} />
  }
  return (
    <>
      <YourChats org={org} chatId={chatId} onChatChange={onChatChange} />
      {page}
    </>
  )
}

interface AskAnywhereProps {
  org: string
  status: AssistantStatus
  places: BuildPlace[]
  chatId: string | null
  onChat: (chatId: string | null) => void
}

function PageLoading() {
  return (
    <LoadingRegion label="Loading the Assistant">
      <Bone className="mx-auto mt-[20vh] h-40 w-full max-w-[680px] rounded-xl" />
    </LoadingRegion>
  )
}

/** A new chat goes where it is picked to; one that has begun stays where it was held. */
function AskAnywhere({ org, status, places, chatId, onChat }: AskAnywhereProps) {
  const [picked, setPicked] = useState<string | null>(null)
  const live = useAssistantStore((s) => (chatId === null ? undefined : s.answers[chatId]))
  const read = useAssistantChat(org, chatId, live !== undefined)
  const options = whereOptions(org, places)
  const chosen =
    options.find(({ value }) => value === picked) ??
    lastUsed(options, recentProjects(org), (project) => recentWorkspaces(org, project))

  if (chatId !== null && !live && read.isPending) return <PageLoading />
  const held = live?.place ?? (read.data?.place ? { org, ...read.data.place } : null)
  const place = held ?? chosen?.place
  if (!place) return <OldChat org={org} chatId={chatId} />

  function handleChat(id: string | null) {
    if (id && place) rememberWorkspace(org, place.project, place.workspace)
    onChat(id)
  }

  function handlePick(value: string) {
    const next = options.find((option) => option.value === value)
    if (next && place) useAssistantStore.getState().rehome(place, next.place)
    setPicked(value)
  }

  return (
    <AskScreen
      place={place}
      status={status}
      chatId={chatId}
      onChat={handleChat}
      draftKey={firstMessageKey(org)}
      where={(busy) =>
        !held &&
        chosen &&
        options.length > 1 && (
          <Select
            variant="inline"
            className="h-8 min-w-0 text-muted-foreground"
            aria-label="Where to build"
            value={chosen.value}
            onValueChange={handlePick}
            options={options}
            disabled={busy}
          />
        )
      }
    />
  )
}

function YourChats({ org, chatId, onChatChange }: AssistantPageProps) {
  const goTo = useGoTo()
  const [open, setOpen] = useState(false)

  function handleOpen() {
    setOpen(true)
  }

  function handleClose() {
    setOpen(false)
  }

  function handlePick({ id, workflow }: AssistantChatItem) {
    setOpen(false)
    if (workflow) {
      goTo(`${itemPath({ ...workflow, org }, workflow)}?${new URLSearchParams({ chat: id })}`)
    } else {
      onChatChange(id)
    }
  }

  function handleDeleted(id: string) {
    if (id === chatId) onChatChange(null)
  }

  return (
    <>
      <TopBarContent>
        <Button
          type="button"
          size="sm"
          variant="ghost"
          className="text-muted-foreground"
          onClick={handleOpen}
        >
          <History aria-hidden="true" />
          Your chats
        </Button>
      </TopBarContent>
      <SidePanel
        open={open}
        onOpenChange={setOpen}
        size="md"
        title="Your chats"
        actions={
          <Button type="button" variant="outline" onClick={handleClose}>
            Close
          </Button>
        }
      >
        <ChatHistory org={org} onPick={handlePick} onDeleted={handleDeleted} />
      </SidePanel>
    </>
  )
}
