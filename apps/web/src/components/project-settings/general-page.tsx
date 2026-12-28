import { useState, type SubmitEvent } from 'react'
import { format } from 'date-fns'
import { ArrowRight, Trash2 } from 'lucide-react'
import { useDeleteProject, useUpdateProject } from '../../data/dashboard/projects'
import { errorFieldOf } from '../../data/dashboard/errors'
import { useProjectGeneral, useProjectRemoval } from '../../data/dashboard/setup'
import { useSetLock } from '../../data/dashboard/locks'
import {
  orgPath,
  projectPagePath,
  shownAddress,
  type ProjectSlugs,
} from '../../lib/dashboard-paths'
import { listNames } from '../../lib/name-list'
import { plural } from '../../lib/plural'
import { failureText } from '../../lib/action-toast'
import type { ProjectScope, ScopeProject } from '../../types/dashboard/scope'
import type { ProjectGeneral } from '../../types/dashboard/setup'
import { BlockedAction } from '../ui/blocked-action'
import { Button } from '../ui/button'
import { ConfirmDialog } from '../ui/confirm-dialog'
import { DangerRow, DangerZone } from '../ui/danger-zone'
import { FormField } from '../ui/form-field'
import { Input } from '../ui/input'
import { InputGroup } from '../ui/input-group'
import { LockSwitch } from '../ui/lock-switch'
import { FormCard } from '../ui/form-card'
import { PageBody, PageIntro } from '../shell/page-intro'
import { LoadedQuery } from '../workspaces/loaded-query'
import { useGoTo } from '../navigation/router-shell-link'
import { TopBarContent } from '../navigation/top-bar-slot'
import { MOVE_PROJECT_COPY } from './move-project-copy'
import { MoveProjectDialog } from './move-project-dialog'
import { ProjectAccountSection } from './project-account-section'
import { useProjectScope } from './use-project-scope'
import { Textarea } from '../ui/textarea'

const FORM_ID = 'project-general'
const INTRO = 'Name, URL and destructive actions.'
const noBody = () => null

interface GeneralPageProps {
  slugs: ProjectSlugs
}

function lockText(name: string, on: boolean): string {
  return on
    ? `On. ${name} and its workspaces can’t be deleted until a project admin or organization owner turns this off.`
    : `Off. Turn on to stop ${name} and its workspaces from being deleted by mistake.`
}

interface FormValues {
  name: string
  slug: string
  description: string
}

function valuesOf(project: ScopeProject, general: ProjectGeneral): FormValues {
  return { name: project.name, slug: project.slug, description: general.description ?? '' }
}

/**
 * `/{org}/{project}/settings` (`ProjectGeneral`): name, URL, description, the
 * Cloudflare account it deploys to, and the danger zone.
 */
export function GeneralPage({ slugs }: GeneralPageProps) {
  const scope = useProjectScope(slugs)
  const general = useProjectGeneral(slugs.org, slugs.project)
  if (!scope) return null
  if (!general.data) {
    return (
      <PageBody>
        <PageIntro title="General" description={INTRO} />
        <LoadedQuery query={general} what="these settings">
          {noBody}
        </LoadedQuery>
      </PageBody>
    )
  }
  // Keyed so the form starts again from the saved values after a save.
  return (
    <GeneralSettings
      key={general.data.updatedAt}
      slugs={slugs}
      scope={scope.project}
      general={general.data}
      orgName={scope.org.org.name}
    />
  )
}

interface GeneralSettingsProps {
  slugs: ProjectSlugs
  scope: ProjectScope
  general: ProjectGeneral
  orgName: string
}

function GeneralSettings({ slugs, scope, general, orgName }: GeneralSettingsProps) {
  const project = scope.project
  const can = scope.viewerCan
  const update = useUpdateProject(slugs.org, slugs.project)
  const remove = useDeleteProject(slugs.org, slugs.project)
  const setLock = useSetLock({ level: 'project', ...slugs })
  const goTo = useGoTo()
  const [values, setValues] = useState(valuesOf(project, general))
  const [dialog, setDialog] = useState<'move' | 'delete' | null>(null)

  const saved = valuesOf(project, general)
  // Compared and sent trimmed, as the server stores them, so "Project 101 " isn't a change.
  const trimmed = {
    name: values.name.trim(),
    slug: values.slug.trim(),
    description: values.description.trim(),
  }
  const dirty =
    trimmed.name !== saved.name ||
    trimmed.slug !== saved.slug ||
    trimmed.description !== saved.description
  const readOnly = !can.manageSettings.allowed
  const lock = project.lock.own
  // Only the delete confirmation names the workspaces.
  const removal = useProjectRemoval(slugs.org, slugs.project, { open: dialog === 'delete' })
  const workspaces = plural(general.workspaces, 'workspace')
  const workflows = plural(general.workflows, 'workflow')
  const removed = removal.data ? listNames(removal.data.workspaces) : workspaces

  function handleChange(field: keyof FormValues, value: string) {
    setValues((v) => ({ ...v, [field]: value }))
    update.reset()
  }

  function handleSubmit(event: SubmitEvent) {
    event.preventDefault()
    update.mutate(
      {
        name: trimmed.name,
        description: trimmed.description || null,
        ...(trimmed.slug !== saved.slug && { slug: trimmed.slug }),
      },
      {
        onSuccess: (updated) => {
          if (updated.slug !== slugs.project) {
            goTo(projectPagePath({ org: slugs.org, project: updated.slug }, 'settings'))
          }
        },
      },
    )
  }

  function handleLockChange(on: boolean) {
    setLock.mutate(on)
  }

  function handleOpenMove() {
    setDialog('move')
  }

  function handleOpenDelete() {
    remove.reset()
    setDialog('delete')
  }

  function handleCloseDialog() {
    setDialog(null)
  }

  function handleDeleteOpenChange(open: boolean) {
    if (!open) setDialog(null)
  }

  function handleDelete() {
    remove.mutate(undefined, { onSuccess: () => goTo(orgPath(slugs.org)) })
  }

  // Each error sits under the field it names; the rest under the name.
  const error = failureText(update.error, 'Couldn’t save the project.')
  const slugError = errorFieldOf(update.error) === 'slug' ? error : undefined
  const nameError = slugError ? undefined : error
  const lockSetBy = lock
    ? { name: lock.setBy.name, date: format(new Date(lock.setAt), 'd MMM') }
    : undefined
  const deleteReason = !can.delete.allowed ? can.delete.reason : undefined
  const moveReason = can.move.allowed ? undefined : can.move.reason
  // A change in flight holds the switch; a refused one says why where the state is described.
  const lockReason = setLock.isPending
    ? 'Saving…'
    : can.toggleLock.allowed
      ? undefined
      : can.toggleLock.reason
  const lockDescription =
    failureText(setLock.error, `Couldn’t ${lock ? 'unlock' : 'lock'} the project.`) ??
    lockText(project.name, lock !== null)
  const deleteSummary = `Deletes ${workspaces}, ${workflows}, their run history and every project key.`
  const deleteWarning = `This removes ${removed}, ${workflows} and all their history. It can’t be undone.`
  const deleteDescription =
    failureText(remove.error, 'Couldn’t delete the project.') ?? deleteWarning

  return (
    <>
      {!readOnly && (
        <TopBarContent>
          <Button
            type="submit"
            form={FORM_ID}
            size="sm"
            loading={update.isPending}
            disabled={!dirty}
          >
            Save changes
          </Button>
        </TopBarContent>
      )}
      <PageBody>
        <PageIntro title="General" description={INTRO} />
        <FormCard id={FORM_ID} onSubmit={handleSubmit}>
          <FormField label="Project name" error={nameError}>
            <Input
              value={values.name}
              onChange={(e) => handleChange('name', e.target.value)}
              disabled={readOnly}
            />
          </FormField>
          <FormField
            label="URL"
            hint="Changing it breaks existing links to this project."
            error={slugError}
          >
            <InputGroup prefix={shownAddress(`/${slugs.org}/`)}>
              <Input
                value={values.slug}
                onChange={(e) => handleChange('slug', e.target.value)}
                disabled={readOnly}
              />
            </InputGroup>
          </FormField>
          <FormField label="Description">
            <Textarea
              value={values.description}
              onChange={(e) => handleChange('description', e.target.value)}
              disabled={readOnly}
            />
          </FormField>
        </FormCard>
        <ProjectAccountSection
          slugs={slugs}
          orgName={orgName}
          projectName={project.name}
          canManage={!readOnly}
        />
        <DangerZone>
          <LockSwitch
            locked={lock !== null}
            onChange={handleLockChange}
            description={lockDescription}
            setBy={setLock.error ? undefined : lockSetBy}
            disabledReason={lockReason}
          />
          <DangerRow
            icon={<ArrowRight aria-hidden="true" />}
            title="Move to another organization"
            description={MOVE_PROJECT_COPY}
            action={
              <BlockedAction reason={moveReason}>
                <Button type="button" variant="outline" size="sm" onClick={handleOpenMove}>
                  Move project
                </Button>
              </BlockedAction>
            }
          />
          <DangerRow
            icon={<Trash2 aria-hidden="true" />}
            tone="danger"
            title="Delete this project"
            description={deleteSummary}
            action={
              <BlockedAction reason={deleteReason}>
                <Button type="button" variant="danger-outline" size="sm" onClick={handleOpenDelete}>
                  Delete project
                </Button>
              </BlockedAction>
            }
          />
        </DangerZone>
      </PageBody>
      {dialog === 'move' && (
        <MoveProjectDialog slugs={slugs} projectName={project.name} onClose={handleCloseDialog} />
      )}
      {dialog === 'delete' && (
        <ConfirmDialog
          open
          onOpenChange={handleDeleteOpenChange}
          icon={Trash2}
          title={`Delete ${project.name}?`}
          description={deleteDescription}
          confirmLabel="Delete project"
          confirmText={project.name}
          onConfirm={handleDelete}
          loading={remove.isPending}
        />
      )}
    </>
  )
}
