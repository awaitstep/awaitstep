import { useState } from 'react'
import { Trash2 } from 'lucide-react'
import type { AssistantChatItem } from '@awaitstep/ir'
import {
  useAssistantChats,
  useAssistantStatus,
  useDeleteChat,
} from '../../data/dashboard/assistant-chats'
import { failureLine } from '../../lib/action-toast'
import { timeAgoOrDay } from '../../lib/time'
import { Button } from '../ui/button'
import { ConfirmDialog } from '../ui/confirm-dialog'
import { LoadError } from '../ui/load-error'
import { LoadMoreButton } from '../ui/load-more-button'
import { Bone, LoadingRegion } from '../ui/skeletons'

interface ChatHistoryProps {
  org: string
  onPick: (chat: AssistantChatItem) => void
  onDeleted: (id: string) => void
}

/** Your chats, newest first. */
export function ChatHistory({ org, onPick, onDeleted }: ChatHistoryProps) {
  const chats = useAssistantChats(org)
  const status = useAssistantStatus(org)
  const remove = useDeleteChat(org)
  const [deleting, setDeleting] = useState<AssistantChatItem | null>(null)

  function handleRetry() {
    void chats.refetch()
  }

  function handleMore() {
    void chats.fetchNextPage()
  }

  function handleClose() {
    setDeleting(null)
  }

  function handleDelete() {
    const { id } = deleting!
    remove.mutate(id, { onSuccess: () => onDeleted(id), onSettled: handleClose })
  }

  if (chats.isError && !chats.data) {
    return (
      <LoadError
        title="Couldn’t load your chats"
        detail={failureLine(chats.error, 'Try again in a moment.')}
        onRetry={handleRetry}
        retrying={chats.isFetching}
      />
    )
  }
  if (!chats.data) {
    return (
      <LoadingRegion label="Loading your chats">
        <Bone className="h-10 w-full" />
        <Bone className="h-10 w-full" />
      </LoadingRegion>
    )
  }
  const provider = status.data?.provider
  return (
    <>
      {chats.data.length === 0 ? (
        <p className="text-sm text-muted-foreground">No chats yet</p>
      ) : (
        <ul className="flex flex-col divide-y divide-border">
          {chats.data.map((chat) => (
            <ChatRow key={chat.id} chat={chat} onPick={onPick} onDelete={setDeleting} />
          ))}
        </ul>
      )}
      <LoadMoreButton
        hasMore={chats.hasNextPage}
        loading={chats.isFetchingNextPage}
        onClick={handleMore}
      />
      <p className="pt-5 text-xs text-muted-foreground">
        Other members can’t see your chats.{provider && ` ${provider} answers them.`}
      </p>
      <ConfirmDialog
        open={deleting !== null}
        onOpenChange={handleClose}
        title="Delete this chat?"
        description="What it built stays."
        confirmLabel="Delete chat"
        loading={remove.isPending}
        onConfirm={handleDelete}
      />
    </>
  )
}

interface ChatRowProps {
  chat: AssistantChatItem
  onPick: (chat: AssistantChatItem) => void
  onDelete: (chat: AssistantChatItem) => void
}

function ChatRow({ chat, onPick, onDelete }: ChatRowProps) {
  function handlePick() {
    onPick(chat)
  }

  function handleDelete() {
    onDelete(chat)
  }

  return (
    <li className="group flex items-center gap-1 py-1.5">
      <button
        type="button"
        onClick={handlePick}
        className="flex min-w-0 flex-1 items-center justify-between gap-3 rounded-md py-1.5 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        <span className="flex min-w-0 flex-col gap-0.5">
          <span className="truncate text-sm group-hover:underline">{chat.title}</span>
          {chat.workflow && (
            <span className="truncate text-xs text-muted-foreground">{chat.workflow.name}</span>
          )}
        </span>
        <span className="shrink-0 text-xs text-muted-foreground">
          {timeAgoOrDay(chat.updatedAt)}
        </span>
      </button>
      <Button
        type="button"
        variant="ghost"
        size="icon"
        onClick={handleDelete}
        aria-label={`Delete ${chat.title}`}
        title="Delete"
        className="size-7 shrink-0 text-muted-foreground opacity-0 focus-visible:opacity-100 group-hover:opacity-100 pointer-coarse:opacity-100 [&_svg]:size-3.5"
      >
        <Trash2 aria-hidden="true" />
      </Button>
    </li>
  )
}
