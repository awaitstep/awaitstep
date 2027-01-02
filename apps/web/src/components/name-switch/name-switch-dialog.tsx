import type { NameSwitchDone, NameSwitchReview } from '@awaitstep/ir'
import { failureLine } from '../../lib/action-toast'
import { useNameSwitchChanges, useSwitchNames } from '../../data/dashboard/name-switch'
import { useItemSlugs } from '../../contexts/editor-scope-context'
import { Button } from '../ui/button'
import { LoadError } from '../ui/load-error'
import { ModalDialog } from '../ui/modal-dialog'

interface NameSwitchDialogProps {
  workflowId: string
  open: boolean
  onOpenChange: (open: boolean) => void
  /**
   * Saves what is unsaved before the switch; resolves to whether it may go
   * on. A refused save has already said why, and nothing is switched.
   */
  onBeforeSwitch?: () => Promise<boolean>
  onSwitched: (done: NameSwitchDone) => void
}

/** The nodes whose name in code changes, and what to read afterwards, before anyone agrees. */
export function NameSwitchDialog({
  workflowId,
  open,
  onOpenChange,
  onBeforeSwitch,
  onSwitched,
}: NameSwitchDialogProps) {
  const slugs = useItemSlugs()
  const changes = useNameSwitchChanges(slugs, workflowId, open)
  const switchNames = useSwitchNames(slugs, workflowId)
  const list = changes.data

  async function handleSwitch() {
    if (!list) return
    let graphHash = list.graphHash
    if (onBeforeSwitch) {
      if (!(await onBeforeSwitch())) return
      // The save moved the workflow on: the list is read again, and the switch builds on it.
      const fresh = await changes.refetch()
      if (!fresh.data) return
      graphHash = fresh.data.graphHash
    }
    // Awaited here, not in the mutation's callbacks: the line that holds this
    // dialog goes as soon as the switch is saved, and its callbacks with it.
    let done: NameSwitchDone
    try {
      done = await switchNames.mutateAsync(graphHash)
    } catch {
      // Someone saved meanwhile, or the save was refused: the list shown is the current one.
      void changes.refetch()
      return
    }
    onOpenChange(false)
    onSwitched(done)
  }

  function handleRetry() {
    void changes.refetch()
  }

  function handleCancel() {
    onOpenChange(false)
  }

  const error = switchNames.error
    ? failureLine(switchNames.error, 'Couldn’t switch the names')
    : null

  return (
    <ModalDialog
      open={open}
      onOpenChange={onOpenChange}
      size="lg"
      title="Switch to lowercase names"
      description="Only names in code change. The live version stays the same until you deploy."
      footerStart={
        list ? (
          <span className="text-xs text-muted-foreground">Saves as v{list.savesAs}</span>
        ) : null
      }
      actions={
        <>
          <Button variant="outline" onClick={handleCancel}>
            Cancel
          </Button>
          <Button
            onClick={handleSwitch}
            disabled={!list || switchNames.isPending || changes.isFetching}
          >
            Switch names
          </Button>
        </>
      }
    >
      {changes.isError && !list ? (
        <LoadError
          title="Couldn’t load the changes"
          detail={failureLine(changes.error, 'Try again.')}
          onRetry={handleRetry}
        />
      ) : !list ? (
        <p className="text-sm text-muted-foreground">Loading…</p>
      ) : (
        <>
          <NameTable renamed={list.renamed} />
          {list.review.length > 0 && <ReviewList review={list.review} />}
        </>
      )}
      {error && (
        <p role="alert" className="text-xs text-status-error">
          {error}
        </p>
      )}
    </ModalDialog>
  )
}

function NameTable({
  renamed,
}: {
  renamed: { nodeId: string; name: string; from: string; to: string }[]
}) {
  return (
    <div className="max-h-64 overflow-y-auto rounded-md border border-border">
      <table className="w-full text-left text-xs">
        <thead className="sticky top-0 bg-muted/60 text-muted-foreground">
          <tr>
            <th className="px-3 py-2 font-medium">Node</th>
            <th className="px-3 py-2 font-medium">Now</th>
            <th className="px-3 py-2 font-medium">New</th>
          </tr>
        </thead>
        <tbody>
          {renamed.map((row) => (
            <tr key={row.nodeId} className="border-t border-border">
              <td className="px-3 py-2">{row.name}</td>
              <td className="px-3 py-2 font-mono text-muted-foreground">{row.from}</td>
              <td className="px-3 py-2 font-mono">{row.to}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

/** What the change was not sure of. Messages wrap to as many lines as they need. */
export function ReviewList({ review }: { review: NameSwitchReview[] }) {
  return (
    <div className="flex flex-col gap-2">
      <h3 className="text-xs font-medium text-foreground">Review afterwards</h3>
      <ul className="flex flex-col gap-2">
        {review.map((one, index) => (
          <li key={index} className="text-xs leading-relaxed text-muted-foreground">
            <span className="font-medium text-foreground">{one.name}</span>: {one.message}
          </li>
        ))}
      </ul>
    </div>
  )
}
