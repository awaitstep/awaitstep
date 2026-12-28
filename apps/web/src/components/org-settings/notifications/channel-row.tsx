import { MoreHorizontal } from 'lucide-react'
import type { ChannelRow as Channel } from '@awaitstep/ir'
import { useTestChannel, useUpdateChannel } from '../../../data/dashboard/notification-channels'
import { cn } from '../../../lib/utils'
import type { ChannelHome } from '../../../lib/channel-home'
import { Button } from '../../ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '../../ui/dropdown-menu'
import { ListRow } from '../../ui/list-card'
import { Tile } from '../../ui/tile'
import { CHANNEL_ICON, channelStatus, channelSubtitle } from './parts/channel-kinds'

interface ChannelRowProps {
  home: ChannelHome
  channel: Channel
  onEdit: () => void
  onDelete: () => void
}

/** A channel in the list: how it is doing, a test, and the rest behind its menu. */
export function ChannelRow({ home, channel, onEdit, onDelete }: ChannelRowProps) {
  const test = useTestChannel(home)
  const update = useUpdateChannel(home)
  const { id, name, kind, enabled } = channel
  const Icon = CHANNEL_ICON[kind]
  const status = test.isPending ? { text: 'Sending a test', failed: false } : channelStatus(channel)

  function handleTest() {
    test.mutate({ id })
  }

  function handleSwitch() {
    update.mutate({ id, enabled: !enabled })
  }

  return (
    <ListRow
      leading={
        <Tile size="sm">
          <Icon />
        </Tile>
      }
      title={name}
      badge={<span className="text-xs text-muted-foreground">{channelSubtitle(channel)}</span>}
      description={
        <span role="status" className={cn(status.failed && 'text-status-error')}>
          {status.text}
        </span>
      }
      trailing={
        <>
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={test.isPending}
            aria-label={`Send a test to ${name}`}
            onClick={handleTest}
          >
            {test.isPending ? 'Sending' : 'Send test'}
          </Button>
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button
                type="button"
                variant="ghost"
                size="icon"
                className="size-8"
                aria-label={`More actions for ${name}`}
              >
                <MoreHorizontal aria-hidden="true" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <DropdownMenuItem onSelect={onEdit}>Edit</DropdownMenuItem>
              <DropdownMenuItem onSelect={handleSwitch}>
                {enabled ? 'Switch off' : 'Switch on'}
              </DropdownMenuItem>
              <DropdownMenuItem onSelect={onDelete} className="text-status-error">
                Delete channel
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </>
      }
    />
  )
}
