import { useState } from 'react'
import { Bell, Plus } from 'lucide-react'
import type { ChannelRow as Channel } from '@awaitstep/ir'
import { useChannels } from '../../../data/dashboard/notification-channels'
import type { ChannelHome } from '../../../lib/channel-home'
import { Button } from '../../ui/button'
import { EmptyState } from '../../ui/empty-state'
import { ListCard } from '../../ui/list-card'
import { SectionHeader } from '../../ui/section-header'
import { ListCardSkeleton, LoadingRegion } from '../../ui/skeletons'
import { WorkspaceLoadError } from '../../workspaces/workspace-load-error'
import { AddChannelDialog } from './add-channel-dialog'
import { AlertRules } from './alert-rules'
import { ChannelDialog } from './channel-dialog'
import { ChannelRow } from './channel-row'
import { DeleteChannelDialog } from './delete-channel-dialog'

type Overlay = { kind: 'add' } | { kind: 'edit' | 'delete'; channel: Channel } | null

interface NotificationChannelsProps {
  home: ChannelHome
  title: string
  caption?: string
  /** Under "What gets sent". */
  rulesCaption: string
}

/** A Notifications page's body: its channels, then what is sent to them. */
export function NotificationChannels({
  home,
  title,
  caption,
  rulesCaption,
}: NotificationChannelsProps) {
  const channels = useChannels(home)
  const [overlay, setOverlay] = useState<Overlay>(null)

  function handleAdd() {
    setOverlay({ kind: 'add' })
  }

  function handleClose() {
    setOverlay(null)
  }

  function handleRetry() {
    void channels.refetch()
  }

  const none = channels.data?.data.length === 0
  const addButton = (
    <Button type="button" size="sm" onClick={handleAdd}>
      <Plus aria-hidden="true" />
      Add channel
    </Button>
  )

  if (channels.isPending) {
    return (
      <LoadingRegion label="Loading channels">
        <ListCardSkeleton rows={2} trailing={1} />
      </LoadingRegion>
    )
  }
  if (!channels.data) {
    return (
      <WorkspaceLoadError
        what="channels"
        error={channels.error}
        onRetry={handleRetry}
        retrying={channels.isFetching}
      />
    )
  }
  return (
    <>
      <section aria-labelledby="channels" className="flex flex-col gap-4">
        <SectionHeader
          id="channels"
          title={title}
          caption={none ? undefined : caption}
          action={none ? undefined : addButton}
        />
        {none ? (
          <EmptyState
            icon={Bell}
            title="No channels yet"
            description="Send alerts to Slack, Discord, Telegram, email or a webhook."
            action={addButton}
          />
        ) : (
          <ListCard label={title}>
            {channels.data.data.map((channel) => (
              <ChannelRow
                key={channel.id}
                home={home}
                channel={channel}
                onEdit={() => setOverlay({ kind: 'edit', channel })}
                onDelete={() => setOverlay({ kind: 'delete', channel })}
              />
            ))}
          </ListCard>
        )}
      </section>
      {(!none || channels.data.sharedDefaults) && (
        <AlertRules
          home={home}
          caption={rulesCaption}
          onlyWithDefaults={none}
          onAddChannel={handleAdd}
        />
      )}
      {overlay?.kind === 'add' && (
        <AddChannelDialog home={home} first={none} onClose={handleClose} />
      )}
      {overlay?.kind === 'edit' && (
        <ChannelDialog
          home={home}
          channel={overlay.channel}
          onDelete={() => setOverlay({ kind: 'delete', channel: overlay.channel })}
          onClose={handleClose}
        />
      )}
      {overlay?.kind === 'delete' && (
        <DeleteChannelDialog home={home} channel={overlay.channel} onClose={handleClose} />
      )}
    </>
  )
}
