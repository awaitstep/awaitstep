import { useState } from 'react'
import { ArrowRightLeft } from 'lucide-react'
import { useQueryClient } from '@tanstack/react-query'
import { useMoveTargets, useMoveWorkflows } from '../../data/dashboard/items'
import { type WorkflowSummary } from '../../lib/api-client'
import { itemPagePath, type WorkspaceSlugs } from '../../lib/dashboard-paths'
import { useGoTo } from '../navigation/router-shell-link'
import { Button } from '../ui/button'
import { FormField } from '../ui/form-field'
import { ModalDialog } from '../ui/modal-dialog'
import { Select } from '../ui/select'
import { Tile } from '../ui/tile'
import { FailureLine } from './failure-line'
import { itemPageKey } from '../../lib/workflows/item-page-cache'

interface MoveItemDialogProps {
  workflow: Pick<WorkflowSummary, 'id' | 'name'>
  slugs: WorkspaceSlugs
  word: string
  onClose: () => void
}

/** Move to workspace: another workspace in the project you can edit; its runs go with it. */
export function MoveItemDialog({ workflow, slugs, word, onClose }: MoveItemDialogProps) {
  const goTo = useGoTo()
  const queryClient = useQueryClient()
  const places = useMoveTargets(slugs)
  const move = useMoveWorkflows(slugs)
  const targets = places.data?.targets ?? []
  const [picked, setPicked] = useState<string | null>(null)
  const target = targets.find((w) => w.id === picked) ?? targets[0]

  function handleMove() {
    if (!target) return
    move.mutate(
      { itemIds: [workflow.id], to: target.id },
      { onSuccess: (result) => void opened(result.moved, target.slug) },
    )
  }

  async function opened(moved: number, to: string) {
    // Nothing moved (it went elsewhere meanwhile): it doesn't live at the new address.
    if (moved === 0) {
      onClose()
      return
    }
    // Its old address is gone: replaced, so Back doesn't land on it. The page there
    // waits for the fresh read below rather than judging the cached one, which still
    // names the old workspace.
    goTo(itemPagePath({ ...slugs, workspace: to }, workflow, 'overview'), { replace: true })
    await queryClient.invalidateQueries({ queryKey: itemPageKey(workflow.id) })
  }

  function handleOpenChange(open: boolean) {
    if (!open && !move.isPending) onClose()
  }

  function handlePick(id: string) {
    setPicked(id)
    move.reset()
  }

  return (
    <ModalDialog
      open
      onOpenChange={handleOpenChange}
      size="md"
      leading={
        <Tile tone="info" size="lg">
          <ArrowRightLeft />
        </Tile>
      }
      title={`Move ${workflow.name}`}
      description={`Its runs and deployments go with it.`}
      actions={
        <>
          <Button type="button" variant="outline" onClick={onClose} disabled={move.isPending}>
            Cancel
          </Button>
          <Button
            type="button"
            onClick={handleMove}
            loading={move.isPending || move.isSuccess}
            disabled={!target}
          >
            Move {word}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        {places.data && targets.length === 0 ? (
          <p className="text-sm text-muted-foreground">
            There’s no other workspace in this project you can edit.
          </p>
        ) : (
          <FormField label="Workspace">
            <Select
              aria-label="Workspace"
              value={target?.id ?? ''}
              onValueChange={handlePick}
              options={targets.map((w) => ({ value: w.id, label: w.name }))}
              disabled={!places.data || move.isPending}
            />
          </FormField>
        )}
        <FailureLine error={move.error} general={`Couldn’t move the ${word}.`} />
      </div>
    </ModalDialog>
  )
}
