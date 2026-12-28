import type { AssistantStatus, BuildPlace } from '@awaitstep/ir'
import { useAssistantStatus } from '../../data/dashboard/assistant-chats'
import { useBuildPlaces } from '../../data/dashboard/pickers'
import { useOrgPlace } from '../../data/dashboard/place'
import { failureLine } from '../../lib/action-toast'
import { cannotSend } from '../../lib/assistant/words'
import type { WorkspaceSlugs } from '../../lib/dashboard-paths'
import { useAssistantStore } from '../../stores/assistant-store'
import { replacedKey, useReplacedChatStore } from '../../stores/replaced-chat-store'
import type { ScopeSlugs } from '../../types/dashboard/scope'
import { LoadError } from '../ui/load-error'
import { Bone, LoadingRegion } from '../ui/skeletons'
import { DockChat } from './dock-chat'
import { DockNotice } from './dock-notice'
import { DockStart } from './dock-start'
import { DockWorkflow, type DockItem } from './dock-workflow'
import { PanelFrame } from './panel-frame'

interface DockPanelProps {
  slugs: ScopeSlugs
  /** The workflow the page is about, on its own pages. */
  item?: DockItem
  /** Null for a new chat. */
  chatId: string | null
  onShowChat: (chatId: string | null) => void
  onClose: () => void
  /** What it made is opening in the editor, and the chat goes on there. */
  onOpened: () => void
}

/** The Assistant over a page: about the workflow the page is of, else a chat for any project the viewer builds in. */
export function DockPanel({ item, ...chat }: DockPanelProps) {
  const { org, project, workspace } = chat.slugs
  if (!item || !project || !workspace) return <PlacesPanel {...chat} />
  const { onClose, onOpened } = chat
  return (
    <PanelFrame className="h-full" onClose={onClose}>
      <WorkflowBody
        // Another workflow has another chat.
        key={item.id}
        place={{ org, project, workspace }}
        item={item}
        onOpened={onOpened}
      />
    </PanelFrame>
  )
}

function PlacesPanel({
  slugs,
  chatId,
  onShowChat,
  onClose,
  onOpened,
}: Omit<DockPanelProps, 'item'>) {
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
      onNewChat={chatId !== null && !answering && !cannotSend(status.data) ? handleNew : undefined}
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

function WorkflowBody(props: { place: WorkspaceSlugs; item: DockItem; onOpened: () => void }) {
  const status = useAssistantStatus(props.place.org)
  if (!status.data) return <NotLoaded reads={[status]} />
  if (status.data.off) return <DockNotice kind="off" />
  return <DockWorkflow {...props} status={status.data} />
}

interface Read {
  data: unknown
  error: Error | null
  isFetching: boolean
  refetch: () => unknown
}

/** While what the panel needs is read, or when it can't be. */
function NotLoaded({ reads }: { reads: readonly Read[] }) {
  const failed = reads.find((read) => read.error && !read.data)

  function handleRetry() {
    void failed?.refetch()
  }

  if (failed) {
    return (
      <div className="px-5 py-4">
        <LoadError
          title="Couldn’t load Steppy"
          detail={failureLine(failed.error, 'Try again in a moment.')}
          onRetry={handleRetry}
          retrying={failed.isFetching}
        />
      </div>
    )
  }
  return (
    <LoadingRegion label="Loading Steppy">
      <Bone className="m-4 h-28 rounded-xl" />
    </LoadingRegion>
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
  if (!status.data || !places.data) return <NotLoaded reads={[status, places]} />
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
  if (status.off || places.length === 0) return <DockNotice kind={status.off ? 'off' : 'viewer'} />
  return <DockChat {...chat} status={status} places={places} />
}
