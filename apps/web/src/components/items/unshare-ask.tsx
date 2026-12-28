import { useRef, useState } from 'react'
import { Unlink2 } from 'lucide-react'
import { useQueryClient } from '@tanstack/react-query'
import type { ItemCallers } from '@awaitstep/ir'
import { unshareImpactQuery } from '../../data/dashboard/items'
import { failureLine } from '../../lib/action-toast'
import { unshareNeedsAsking, unshareWarning } from '../../lib/workflows/called-by'
import { Button } from '../ui/button'
import { ModalDialog } from '../ui/modal-dialog'
import { Tile } from '../ui/tile'

/** The item whose unshare is waiting on the answer, and what Confirm does. */
interface WaitingUnshare {
  item: { id: string; name: string }
  /** Who calls it; null when the read failed, and the warning can't be said. */
  callers: ItemCallers | null
  error: string | null
  unshare: () => void
}

/**
 * Unsharing is asked about first only when other workspaces call it: pressing
 * the switch off or Unshare reads who does, and goes ahead when none do.
 * Unsharing is never blocked — a caller keeps what is deployed until it is
 * deployed again, and Confirm still unshares.
 */
export function useUnshareAsk() {
  const client = useQueryClient()
  const [waiting, setWaiting] = useState<WaitingUnshare | null>(null)
  // One ask at a time: the switch and the button stay clickable while the
  // read is in flight, and two presses must not unshare twice.
  const asking = useRef(false)

  async function ask(
    slugs: { org: string; project: string; workspace: string },
    item: { id: string; name: string },
    unshare: () => void,
  ) {
    if (asking.current) return
    asking.current = true
    try {
      const callers = await client.fetchQuery(unshareImpactQuery(slugs, item.id))
      if (!unshareNeedsAsking(callers)) {
        unshare()
        return
      }
      setWaiting({ item, callers, error: null, unshare })
    } catch (err) {
      // The warning could not be read: ask anyway, saying so, so the unshare
      // is never dropped without a word.
      setWaiting({
        item,
        callers: null,
        error: failureLine(err, 'Couldn’t check who calls it.'),
        unshare,
      })
    } finally {
      asking.current = false
    }
  }

  function confirm() {
    if (waiting) waiting.unshare()
    setWaiting(null)
  }

  function close() {
    setWaiting(null)
  }

  return { ask, waiting, confirm, close }
}

interface UnshareDialogProps {
  waiting: WaitingUnshare
  onConfirm: () => void
  onClose: () => void
}

/** The one question Unshare asks: who calls it in another workspace, and to go on. */
export function UnshareDialog({ waiting, onConfirm, onClose }: UnshareDialogProps) {
  const warning = unshareWarning(waiting.callers ?? undefined)

  function handleOpenChange(open: boolean) {
    if (!open) onClose()
  }

  return (
    <ModalDialog
      open
      onOpenChange={handleOpenChange}
      size="sm"
      leading={
        <Tile tone="warn" size="lg">
          <Unlink2 />
        </Tile>
      }
      title={`Unshare ${waiting.item.name}?`}
      actions={
        <>
          <Button type="button" variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button type="button" onClick={onConfirm}>
            Unshare
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-3">
        {warning ? (
          <p className="text-sm text-status-warning">{warning}</p>
        ) : (
          <>
            <p className="text-sm text-muted-foreground">
              {waiting.error ?? 'Couldn’t check who calls it.'}
            </p>
            <p className="text-sm text-muted-foreground">Unshare it anyway?</p>
          </>
        )}
      </div>
    </ModalDialog>
  )
}
