import { useState } from 'react'
import { ArrowRightLeft, Info } from 'lucide-react'
import type { MoveItem } from '@awaitstep/ir'
import { useMoveItems, useMoveTargets, useMoveWorkflows } from '../../data/dashboard/items'
import type { WorkspaceSlugs } from '../../lib/dashboard-paths'
import { failureText } from '../../lib/action-toast'
import { Banner } from '../ui/banner'
import { Button } from '../ui/button'
import { CheckboxCard } from '../ui/choice-card'
import { FieldGroup, FormField } from '../ui/form-field'
import { LoadMoreButton } from '../ui/load-more-button'
import { ModalDialog } from '../ui/modal-dialog'
import { Select } from '../ui/select'
import { Tile } from '../ui/tile'
import { ITEM_KIND_LABEL } from '../items/item-kind'
import { moveCount } from './move-count'

interface MoveWorkflowsDialogProps {
  slugs: WorkspaceSlugs
  workspaceName: string
  projectName: string
  onClose: () => void
}

/** "Workflow · deployed v2", "Workflow · shared". */
function itemDetail(item: MoveItem): string {
  const kind = ITEM_KIND_LABEL[item.kind]
  if (item.shared) return `${kind} · shared`
  return item.deployed ? `${kind} · deployed v${item.version}` : `${kind} · draft`
}

/** "Move workflows out of Sales" (`MoveWorkflows`): pick a workspace in the project and what goes. */
export function MoveWorkflowsDialog({
  slugs,
  workspaceName,
  projectName,
  onClose,
}: MoveWorkflowsDialogProps) {
  const places = useMoveTargets(slugs)
  const list = useMoveItems(slugs)
  const move = useMoveWorkflows(slugs)
  const targets = places.data?.targets ?? []
  const items = list.data?.items ?? []
  const [picked, setPicked] = useState<string | null>(null)
  const [selected, setSelected] = useState<Set<string>>(new Set())
  const to = picked ?? targets[0]?.id ?? null

  function handleOpenChange(open: boolean) {
    if (!open) onClose()
  }

  function handleMore() {
    void list.fetchNextPage()
  }

  function handleTarget(id: string) {
    setPicked(id)
    move.reset()
  }

  function handleToggle(id: string, on: boolean) {
    setSelected((current) => {
      const next = new Set(current)
      if (on) next.add(id)
      else next.delete(id)
      return next
    })
    move.reset()
  }

  function handleMove() {
    if (!to) return
    move.mutate({ itemIds: [...selected], to }, { onSuccess: onClose })
  }

  const count = selected.size
  const moveLabel = `Move ${moveCount(items.filter((i) => selected.has(i.id)))}`
  const nowhere = places.data !== undefined && targets.length === 0
  const onlyWorkspace = places.data?.onlyWorkspace ?? false
  const canMove = count > 0 && to !== null && !move.isPending
  const target = to ?? ''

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
      title={`Move workflows out of ${workspaceName}`}
      description="Pick what to move and where."
      actions={
        <>
          <Button type="button" variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button type="button" onClick={handleMove} disabled={!canMove}>
            {moveLabel}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-5">
        {nowhere ? (
          <p className="text-sm text-foreground/90">
            {onlyWorkspace
              ? `${workspaceName} is the only workspace in ${projectName}. Create another one to move workflows into.`
              : `There’s no other workspace in ${projectName} you can edit.`}
          </p>
        ) : (
          <FormField
            label="Move to"
            hint={`Lists workspaces in ${projectName}.`}
            error={failureText(move.error, 'Couldn’t move the workflows.')}
          >
            <Select
              value={target}
              onValueChange={handleTarget}
              options={targets.map((w) => ({ value: w.id, label: w.name }))}
            />
          </FormField>
        )}
        <FieldGroup
          legend={`From ${workspaceName} · ${count} of ${list.data?.total ?? 0} selected`}
        >
          <span className="flex flex-col gap-2">
            {items.map((item) => (
              <CheckboxCard
                key={item.id}
                checked={selected.has(item.id)}
                onChange={(on) => handleToggle(item.id, on)}
                title={item.name}
                description={itemDetail(item)}
              />
            ))}
          </span>
          <LoadMoreButton
            hasMore={list.hasNextPage}
            loading={list.isFetchingNextPage}
            onClick={handleMore}
          />
        </FieldGroup>
        <Banner tone="info" icon={Info}>
          Run history and deployments move with them. Their workers keep running; {workspaceName}{' '}
          people lose access unless they’re also in the workspace you pick.
        </Banner>
      </div>
    </ModalDialog>
  )
}
