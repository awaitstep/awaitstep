import { useRef, useState } from 'react'
import { AlertTriangle } from 'lucide-react'
import type { NameSwitchChanges, NameSwitchDone, NameSwitchReview } from '@awaitstep/ir'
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
   * on. A refused save has already said why, and nothing is switched. Absent
   * when nothing is unsaved.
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
  // The list is of the saved workflow: unsaved edits may hold the fix, so saving them comes first.
  const toFix = (list?.fixFirst.length ?? 0) > 0
  const blocked = toFix && !onBeforeSwitch
  const [saving, setSaving] = useState(false)
  const busy = useRef(false)

  /** Saves what is unsaved and answers with the list the switch may build on, or null to stop. */
  async function savedFirst(shown: NameSwitchChanges): Promise<NameSwitchChanges | null> {
    if (!onBeforeSwitch) return shown
    if (!(await onBeforeSwitch())) {
      // The refused save says why where it is made: nothing stays open over it.
      onOpenChange(false)
      return null
    }
    // The save moved the workflow on: the list is read again.
    const fresh = (await changes.refetch()).data
    if (!fresh) return null
    // A different list is one nobody agreed to yet: it is shown, and waits for its own click.
    // One that still has something to fix would be refused.
    return fresh.fixFirst.length === 0 && sameChanges(fresh, shown) ? fresh : null
  }

  async function handleSwitch() {
    if (!list) return
    // One switch per click: a second click before the first is answered does nothing.
    if (busy.current) return
    busy.current = true
    setSaving(true)
    try {
      await switchFrom(list)
    } finally {
      busy.current = false
      setSaving(false)
    }
  }

  async function switchFrom(shown: NameSwitchChanges) {
    const agreed = await savedFirst(shown)
    if (!agreed) return
    const graphHash = agreed.graphHash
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
            disabled={!list || blocked || saving || switchNames.isPending || changes.isFetching}
          >
            Switch names
          </Button>
        </>
      }
    >
      {changes.isError && !list ? (
        <LoadError
          title="Couldn’t load the changes"
          detail={failureLine(changes.error, 'Try again in a moment.')}
          onRetry={handleRetry}
        />
      ) : !list ? (
        <p className="text-sm text-muted-foreground">Loading…</p>
      ) : (
        <>
          {list.fixFirst.length > 0 && <ReviewList title="Fix first" review={list.fixFirst} />}
          {toFix && onBeforeSwitch && (
            <p className="text-xs text-muted-foreground">
              This list doesn’t include your unsaved changes. “Switch names” saves them and checks
              again.
            </p>
          )}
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

/** What to fix before the switch, or what it was not sure of. Messages wrap to as many lines as they need. */
export function ReviewList({
  title = 'Review afterwards',
  review,
}: {
  title?: string
  review: NameSwitchReview[]
}) {
  return (
    <div className="flex flex-col gap-2">
      <h3 className="text-xs font-medium text-foreground">{title}</h3>
      <ul className="flex flex-col gap-2">
        {review.map((one, index) => (
          <li key={index} className="flex gap-2 text-xs leading-relaxed text-muted-foreground">
            <AlertTriangle
              className="mt-0.5 size-3.5 shrink-0 text-status-warning"
              aria-hidden="true"
            />
            <span>
              <span className="font-medium text-foreground">{one.name}</span>: {one.message}
            </span>
          </li>
        ))}
      </ul>
    </div>
  )
}

/** Whether two reads list the same names and the same things to fix and to review. */
function sameChanges(a: NameSwitchChanges, b: NameSwitchChanges): boolean {
  return (
    JSON.stringify([a.renamed, a.fixFirst, a.review]) ===
    JSON.stringify([b.renamed, b.fixFirst, b.review])
  )
}
