import { useState } from 'react'
import { EyeOff, Trash2 } from 'lucide-react'
import { useQuery } from '@tanstack/react-query'
import { STILL_DEPLOYED_REASONS, type ItemHead, type ItemRemoval } from '@awaitstep/ir'
import { useQueries } from '../../contexts/api-client-context'
import { plural } from '../../lib/plural'
import { calledByWarning } from '../../lib/workflows/called-by'
import { deleteLocks, deleteNeedsTakeDown } from '../../lib/workflows/delete-choice'
import { takeDownChoice } from '../../lib/workflows/take-down-choice'
import { timeAgo } from '../../lib/time'
import type { useWorkflowActions } from '../dashboard/use-workflow-actions'
import { Banner } from '../ui/banner'
import { Button } from '../ui/button'
import { RadioCardGroup } from '../ui/choice-card'
import { ModalDialog } from '../ui/modal-dialog'
import { Bone } from '../ui/skeletons'
import { Tile } from '../ui/tile'
import { FailureLine } from './failure-line'
import { LockedLiveBanner } from './locked-live-banner'

type Actions = ReturnType<typeof useWorkflowActions>

interface TakeDownDialogProps {
  item: Pick<ItemHead, 'id' | 'name'>
  takedown: Actions['takedown']
  /** May record it as down when the account refuses: the project's admins. */
  canForget: boolean
  onClose: () => void
}

/**
 * Take down (board `WorkflowActions`): the worker stops on one account; the
 * item stays. Live on more than one, it asks which.
 */
export function TakeDownDialog({ item, takedown, canForget, onClose }: TakeDownDialogProps) {
  const queries = useQueries()
  // What is live on each account, newest first, as of opening.
  const query = useQuery(queries.itemPage.live(item.id))
  // A read that failed leaves an earlier opening's answer behind: not one to act on.
  const live = query.isFetchedAfterMount && !query.isError ? (query.data ?? []) : []
  const [choice, setChoice] = useState<string | null>(null)
  // The newest as of opening, until another is picked.
  if (choice === null && live[0]) setChoice(live[0].accountId)
  const { target, choosing, lockedReason } = takeDownChoice(live, choice)
  const options = live.map((l) => {
    const when =
      l.version !== null ? `v${l.version} · ${timeAgo(l.deployedAt)}` : timeAgo(l.deployedAt)
    return {
      value: l.accountId,
      title: l.account,
      description: l.locked ? `${when} · Locked` : when,
    }
  })

  function handleConfirm() {
    if (target) takedown.mutate({ connectionId: target.accountId }, { onSuccess: onClose })
  }

  function handleForget() {
    if (target) {
      takedown.mutate({ connectionId: target.accountId, forget: true }, { onSuccess: onClose })
    }
  }

  function handleOpenChange(open: boolean) {
    if (!open && !takedown.isPending) onClose()
  }

  let title = `Take down ${item.name}?`
  if (!choosing && target?.version != null) title = `Take down v${target.version}?`

  return (
    <ModalDialog
      open
      onOpenChange={handleOpenChange}
      size="sm"
      leading={
        <Tile tone="warn" size="lg">
          <EyeOff />
        </Tile>
      }
      title={title}
      actions={
        <>
          <Button type="button" variant="outline" onClick={onClose} disabled={takedown.isPending}>
            Cancel
          </Button>
          <Button
            type="button"
            className="bg-status-warning text-background hover:bg-status-warning/90"
            onClick={handleConfirm}
            loading={takedown.isPending}
            disabled={!target || target.locked}
          >
            Take down
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-3">
        {query.isFetching && live.length === 0 && <Bone className="h-4 w-48" />}
        {choosing && (
          <RadioCardGroup
            legend="Take it down from"
            value={target?.accountId ?? ''}
            onChange={setChoice}
            options={options}
          />
        )}
        {target && lockedReason ? (
          <LockedLiveBanner workflowId={item.id} versionId={target.versionId}>
            {lockedReason}
          </LockedLiveBanner>
        ) : (
          <p className="text-sm text-muted-foreground">
            The worker stops answering{target ? ` on ${target.account}` : ''}, and runs still going
            there end. You can deploy it again any time.
          </p>
        )}
        <FailureLine error={query.error} general="Couldn’t read where it’s live." />
        <FailureLine error={takedown.error} general="Couldn’t take it down." />
        {canForget && takedown.isError && target && !target.locked && (
          <Banner
            tone="warn"
            action={
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={handleForget}
                disabled={takedown.isPending}
              >
                Remove here
              </Button>
            }
          >
            Lost access to the account? Remove it here, then delete the worker in Cloudflare.
          </Banner>
        )}
      </div>
    </ModalDialog>
  )
}

interface DeleteItemDialogProps {
  item: Pick<ItemHead, 'id' | 'name' | 'kind'>
  remove: Actions['remove']
  onClose: () => void
}

/** "Its 12 versions and 128 runs go with it"; vaguer until they are counted. */
function deleteLine(kind: ItemHead['kind'], removal: ItemRemoval | undefined): string {
  const isFunction = kind === 'script'
  const versions = removal?.versions ? `Its ${plural(removal.versions, 'version')}` : 'Its versions'
  let goes: string
  if (isFunction) goes = `${versions} ${removal?.versions === 1 ? 'goes' : 'go'} with it.`
  else if (!removal) goes = `${versions} and runs go with it.`
  else goes = `${versions} and ${plural(removal.runs, 'run')} go with it.`
  return goes
}

/** Delete (board `WorkflowActions`): what goes with it; refused while it is deployed or a live version is locked. */
export function DeleteItemDialog({ item, remove, onClose }: DeleteItemDialogProps) {
  const queries = useQueries()
  // Counted as of opening; Delete waits for it, and a read that failed is said
  // rather than guessed around.
  const removal = useQuery(queries.itemPage.removal(item.id))
  const word = item.kind === 'script' ? 'function' : 'workflow'
  const locks = deleteLocks(removal.data)
  const needsTakeDown = deleteNeedsTakeDown(removal.data)
  // Advisory: it still deletes, but whose next deploy it breaks is said first.
  const calledBy = calledByWarning(removal.data?.calledBy)

  function handleConfirm() {
    remove.mutate()
  }

  function handleOpenChange(open: boolean) {
    if (!open && !remove.isPending) onClose()
  }

  return (
    <ModalDialog
      open
      onOpenChange={handleOpenChange}
      size="sm"
      leading={
        <Tile tone="fail" size="lg">
          <Trash2 />
        </Tile>
      }
      title={`Delete ${item.name}?`}
      actions={
        <>
          <Button type="button" variant="outline" onClick={onClose} disabled={remove.isPending}>
            Cancel
          </Button>
          <Button
            type="button"
            variant="destructive"
            onClick={handleConfirm}
            loading={remove.isPending || remove.isSuccess}
            // What refuses it and who calls it come with the read, so Delete waits for it.
            disabled={locks.length > 0 || needsTakeDown || removal.isPending}
          >
            Delete {word}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-3">
        <p className="text-sm text-muted-foreground">{deleteLine(item.kind, removal.data)}</p>
        {calledBy && <p className="text-sm text-status-warning">{calledBy}</p>}
        {locks.map((l) => (
          <LockedLiveBanner key={l.accountId} workflowId={item.id} versionId={l.versionId}>
            {l.reason}
          </LockedLiveBanner>
        ))}
        {needsTakeDown && locks.length === 0 && (
          <Banner tone="warn">{STILL_DEPLOYED_REASONS.workflow}</Banner>
        )}
        <FailureLine error={removal.error} general="Couldn’t check what deleting it affects." />
        <FailureLine error={remove.error} general={`Couldn’t delete the ${word}.`} />
      </div>
    </ModalDialog>
  )
}
