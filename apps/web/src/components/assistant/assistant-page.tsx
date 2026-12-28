import { useState } from 'react'
import { History, Sparkles } from 'lucide-react'
import type { AssistantChatItem, AssistantStatus, BuildPlace } from '@awaitstep/ir'
import { useAssistantStatus } from '../../data/dashboard/assistant-chats'
import { useBuildPlaces } from '../../data/dashboard/pickers'
import { itemPath } from '../../lib/dashboard-paths'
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
        <LoadingRegion label="Loading the Assistant">
          <Bone className="mx-auto mt-[20vh] h-40 w-full max-w-[680px] rounded-xl" />
        </LoadingRegion>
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
  return (
    <>
      <YourChats org={org} chatId={chatId} onChatChange={onChatChange} />
      {places.data.length === 0 && chatId === null ? (
        <OrgFirstScreen org={org} status={status.data} />
      ) : (
        <PageBody>
          <AskAnywhere
            org={org}
            status={status.data}
            places={places.data}
            chatId={chatId}
            onChat={onChatChange}
          />
        </PageBody>
      )}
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

function AskAnywhere({ org, status, places, chatId, onChat }: AskAnywhereProps) {
  const [picked, setPicked] = useState<string | null>(null)
  const options = whereOptions(org, places)
  const chosen =
    options.find(({ value }) => value === picked) ??
    lastUsed(options, recentProjects(org), (project) => recentWorkspaces(org, project))

  if (!chosen) return null
  const { place, value } = chosen

  // A reload in the middle of a chat goes on in the same place.
  function handleChat(id: string | null) {
    if (id) rememberWorkspace(org, place.project, place.workspace)
    onChat(id)
  }

  return (
    <AskScreen
      place={place}
      status={status}
      chatId={chatId}
      onChat={handleChat}
      draftKey={firstMessageKey(org)}
      where={(busy) =>
        options.length > 1 && (
          <Select
            variant="inline"
            className="h-8 min-w-0 text-muted-foreground"
            aria-label="Where to build"
            value={value}
            onValueChange={setPicked}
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
