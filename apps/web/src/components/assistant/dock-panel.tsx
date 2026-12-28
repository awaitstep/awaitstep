import type { AssistantStatus, BuildPlace } from '@awaitstep/ir'
import { useAssistantStatus } from '../../data/dashboard/assistant-chats'
import { useBuildPlaces } from '../../data/dashboard/pickers'
import { useOrgPlace } from '../../data/dashboard/place'
import { failureLine } from '../../lib/action-toast'
import { useAssistantStore } from '../../stores/assistant-store'
import { replacedKey, useReplacedChatStore } from '../../stores/replaced-chat-store'
import type { ScopeSlugs } from '../../types/dashboard/scope'
import { LoadError } from '../ui/load-error'
import { Bone, LoadingRegion } from '../ui/skeletons'
import { DockChat } from './dock-chat'
import { DockStart } from './dock-start'
import { PanelFrame } from './panel-frame'

interface DockPanelProps {
  slugs: ScopeSlugs
  /** Null for a new chat. */
  chatId: string | null
  onShowChat: (chatId: string | null) => void
  onClose: () => void
  /** What it made is opening in the editor, and the chat goes on there. */
  onOpened: () => void
}

/** The Assistant over a page: a chat for any project the viewer builds in. */
export function DockPanel({ slugs, chatId, onShowChat, onClose, onOpened }: DockPanelProps) {
  const { org } = slugs
  const status = useAssistantStatus(org)
  const places = useBuildPlaces(org)
  const answering = useAssistantStore((s) => chatId !== null && s.answers[chatId] !== undefined)

  function handleNew() {
    useReplacedChatStore.getState().leave(replacedKey(org, undefined), chatId!)
    onShowChat(null)
  }

  return (
    <PanelFrame
      className="h-full"
      onNewChat={chatId !== null && !answering ? handleNew : undefined}
      onClose={onClose}
    >
      <DockBody
        slugs={slugs}
        chatId={chatId}
        status={status}
        places={places}
        onShowChat={onShowChat}
        onOpened={onOpened}
      />
    </PanelFrame>
  )
}

interface DockBodyProps {
  slugs: ScopeSlugs
  chatId: string | null
  status: ReturnType<typeof useAssistantStatus>
  places: ReturnType<typeof useBuildPlaces>
  onShowChat: (chatId: string | null) => void
  onOpened: () => void
}

function DockBody({ status, places, ...chat }: DockBodyProps) {
  const failed = [status, places].find((read) => read.error && !read.data)

  function handleRetry() {
    void failed?.refetch()
  }

  if (failed) {
    return (
      <div className="px-5 py-4">
        <LoadError
          title="Couldn’t load the Assistant"
          detail={failureLine(failed.error, 'Try again in a moment.')}
          onRetry={handleRetry}
          retrying={failed.isFetching}
        />
      </div>
    )
  }
  if (!status.data || !places.data) {
    return (
      <LoadingRegion label="Loading the Assistant">
        <Bone className="mx-4 h-28 rounded-xl" />
      </LoadingRegion>
    )
  }
  return <DockWithPlaces {...chat} status={status.data} places={places.data} />
}

interface DockWithPlacesProps extends Omit<DockBodyProps, 'status' | 'places'> {
  status: AssistantStatus
  places: BuildPlace[]
}

function DockWithPlaces({ status, places, ...chat }: DockWithPlacesProps) {
  const { org, project } = chat.slugs
  const mayStart = useOrgPlace(org)?.viewerCan.createProject.allowed ?? false
  // Inside a project they do have one, and only may not build there.
  if (!status.off && places.length === 0 && mayStart && !project) {
    return <DockStart org={org} status={status} />
  }
  if (status.off || places.length === 0) {
    return (
      <div className="m-auto px-6 text-center">
        <p className="text-sm font-semibold">
          {status.off ? 'The Assistant is off' : 'You can’t build workflows yet'}
        </p>
        {!status.off && (
          <p className="pt-1 text-sm text-muted-foreground">
            Ask an admin for the Editor role in a workspace.
          </p>
        )}
      </div>
    )
  }
  return <DockChat {...chat} status={status} places={places} />
}
