import { useState } from 'react'
import { ArrowRight } from 'lucide-react'
import { useMoveProject } from '../../data/dashboard/projects'
import { useMoveOrgs } from '../../data/dashboard/pickers'
import {
  dashboardPath,
  projectPagePath,
  withNewDialog,
  type ProjectSlugs,
} from '../../lib/dashboard-paths'
import { failureText } from '../../lib/action-toast'
import { Button, buttonVariants } from '../ui/button'
import { FormField } from '../ui/form-field'
import { ModalDialog } from '../ui/modal-dialog'
import { Select } from '../ui/select'
import { ShellLink } from '../ui/shell-link'
import { Tile } from '../ui/tile'
import { useGoTo } from '../navigation/router-shell-link'
import { MOVE_PROJECT_COPY } from './move-project-copy'

interface MoveProjectDialogProps {
  slugs: ProjectSlugs
  projectName: string
  onClose: () => void
}

/**
 * Move a project to another organization (no board; D-P3-5). Lists only the
 * orgs where the viewer is an owner or admin; lands on the project's General
 * page at its new address.
 */
export function MoveProjectDialog({ slugs, projectName, onClose }: MoveProjectDialogProps) {
  const orgs = useMoveOrgs(slugs.org, slugs.project)
  const move = useMoveProject(slugs.org, slugs.project)
  const goTo = useGoTo()
  const targets = orgs.data ?? []
  const [picked, setPicked] = useState<string | null>(null)
  const target = targets.find((org) => org.slug === picked) ?? targets[0] ?? null

  function handleOpenChange(open: boolean) {
    if (!open) onClose()
  }

  function handlePick(slug: string) {
    setPicked(slug)
    move.reset()
  }

  const redirecting = move.isPending || move.isSuccess

  function handleMove() {
    if (!target || redirecting) return
    move.mutate(target, {
      onSuccess: (moved) => goTo(projectPagePath(moved, 'settings')),
    })
  }

  const canMove = target !== null
  const actions = canMove ? (
    <>
      <Button type="button" variant="outline" onClick={onClose}>
        Cancel
      </Button>
      <Button type="button" onClick={handleMove} loading={redirecting}>
        Move project
      </Button>
    </>
  ) : (
    <Button type="button" onClick={onClose}>
      Close
    </Button>
  )

  let body
  if (orgs.isError) {
    body = (
      <p role="alert" className="text-sm text-status-error">
        Couldn’t load your organizations.
      </p>
    )
  } else if (!orgs.data) {
    body = <p className="text-sm text-muted-foreground">Loading your organizations…</p>
  } else if (!target) {
    body = (
      <div className="flex flex-col gap-3">
        <p className="text-sm text-foreground/90">
          You aren’t an owner or admin of another organization, so there’s nowhere to move{' '}
          {projectName} to.
        </p>
        <ShellLink
          href={withNewDialog(dashboardPath(), 'org')}
          className={buttonVariants({ variant: 'outline', size: 'sm', className: 'self-start' })}
        >
          New organization
        </ShellLink>
      </div>
    )
  } else {
    body = (
      <FormField label="Move to" error={failureText(move.error, 'Couldn’t move the project.')}>
        <Select
          value={target.slug}
          onValueChange={handlePick}
          options={targets.map((org) => ({ value: org.slug, label: org.name }))}
        />
      </FormField>
    )
  }

  return (
    <ModalDialog
      open
      onOpenChange={handleOpenChange}
      size="sm"
      leading={
        <Tile tone="warn" size="lg">
          <ArrowRight />
        </Tile>
      }
      title={`Move ${projectName}`}
      description={MOVE_PROJECT_COPY}
      actions={actions}
    >
      {body}
    </ModalDialog>
  )
}
