import { Trash2 } from 'lucide-react'
import { ALERT_LABEL, type ChannelRemoval } from '@awaitstep/ir'
import { useChannelRemoval, useDeleteChannel } from '../../../data/dashboard/notification-channels'
import type { ChannelHome } from '../../../lib/channel-home'
import { Button } from '../../ui/button'
import { DataTable, type DataColumn } from '../../ui/data-table'
import { ModalDialog } from '../../ui/modal-dialog'
import { Tile } from '../../ui/tile'

type LosingAlert = ChannelRemoval['alerts'][number]

const COLUMNS: DataColumn<LosingAlert>[] = [
  { id: 'alert', header: 'Alert', cell: (alert) => ALERT_LABEL[alert.kind] },
  {
    id: 'left',
    header: 'Still goes to',
    cell: (alert) =>
      alert.stillGoesTo.length > 0 || alert.toDefault ? (
        alert.stillGoesTo.join(', ') || 'Instance default'
      ) : (
        <span className="text-status-warning">No channel</span>
      ),
  },
]

function usedBy(count: number): string {
  if (count === 0) return 'No alert uses this channel.'
  return count === 1 ? '1 alert uses this channel.' : `${count} alerts use this channel.`
}

interface DeleteChannelDialogProps {
  home: ChannelHome
  channel: { id: string; name: string }
  onClose: () => void
}

/** Deleting a channel, with the alerts that lose it and where they still go. */
export function DeleteChannelDialog({ home, channel, onClose }: DeleteChannelDialogProps) {
  const removal = useChannelRemoval(home, channel.id)
  const remove = useDeleteChannel(home)
  const alerts = removal.data?.alerts

  function handleOpenChange(open: boolean) {
    if (!open) onClose()
  }

  function handleDelete() {
    remove.mutate(channel.id, { onSuccess: onClose })
  }

  return (
    <ModalDialog
      open
      onOpenChange={handleOpenChange}
      size="md"
      leading={
        <Tile tone="fail" size="lg">
          <Trash2 />
        </Tile>
      }
      title={`Delete ${channel.name}?`}
      description={alerts ? usedBy(alerts.length) : 'Checking which alerts use it…'}
      actions={
        <>
          <Button type="button" variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button
            type="button"
            variant="destructive"
            // A read that failed must not keep a channel from going.
            disabled={removal.isPending || remove.isPending}
            onClick={handleDelete}
          >
            Delete channel
          </Button>
        </>
      }
    >
      {alerts && alerts.length > 0 && (
        <DataTable
          caption="Alerts that use this channel"
          columns={COLUMNS}
          rows={alerts}
          getRowKey={(alert) => alert.kind}
          minWidth="0"
        />
      )}
    </ModalDialog>
  )
}
