import { failureText } from '../../lib/action-toast'
import { useState } from 'react'
import { Plus } from 'lucide-react'
import {
  useProjectKeys,
  useRevokeProjectKey,
  useRevokeProjectKeyScope,
  useWorkspaceKeyCounts,
} from '../../data/dashboard/api-keys'
import {
  orgPath,
  projectPagePath,
  withNewDialog,
  workspaceSettingsPath,
  type ProjectSlugs,
} from '../../lib/dashboard-paths'
import type { ApiKey } from '../../types/dashboard/api-keys'
import { Banner } from '../ui/banner'
import { buttonVariants } from '../ui/button'
import { ConfirmDialog } from '../ui/confirm-dialog'
import { ShellLink } from '../ui/shell-link'
import { ScopeChip } from '../ui/workspace-dot'
import { PageBody, PageIntro } from '../shell/page-intro'
import { pickWorkspace, recentWorkspaces } from '../navigation/scope-memory'
import { TopBarContent } from '../navigation/top-bar-slot'
import { lastUsedLabel } from '../keys/parts/key-format'
import { KeySection } from '../keys/key-section'
import { KeyLevelCards } from '../keys/parts/key-level-cards'
import { OverviewCard } from '../workspaces/parts/overview-card'
import { useProjectScope } from './use-project-scope'
import { CreateKeyDialog } from '../keys/create-key-dialog'
import { KeyChangeDialog } from '../keys/key-change-dialog'
import type { KeyChange } from '../keys/parts/key-row-actions'

interface KeysPageProps {
  slugs: ProjectSlugs
  /** `?new=key` opens Create an access key. */
  createOpen: boolean
  onCloseCreate: () => void
}

type Revoking = { key: ApiKey; kind: 'whole' | 'scope' }

function revokeText(revoking: Revoking): string {
  const used = lastUsedLabel(revoking.key.lastUsedAt).toLowerCase()
  if (revoking.kind === 'scope') {
    return `This project stops using ${revoking.key.prefix}; the key keeps working for its other projects (last used: ${used}). This can’t be undone.`
  }
  return `Anything using ${revoking.key.prefix} stops working immediately (last used: ${used}). Keys it minted stop too. This can’t be undone.`
}

/**
 * `/{org}/{project}/api-keys` (project level): the project's own keys, the
 * keys reaching it from the organization (each revocable just for this
 * project), and a count per workspace.
 */
export function KeysPage({ slugs, createOpen, onCloseCreate }: KeysPageProps) {
  const scope = useProjectScope(slugs)
  const own = useProjectKeys(slugs.org, slugs.project, 'own')
  const reaching = useProjectKeys(slugs.org, slugs.project, 'reaching')
  const workspaceKeys = useWorkspaceKeyCounts(slugs.org, slugs.project).data ?? []
  const revoke = useRevokeProjectKey(slugs.org, slugs.project)
  const revokeScope = useRevokeProjectKeyScope(slugs.org, slugs.project)
  const [revoking, setRevoking] = useState<Revoking | null>(null)
  const [changing, setChanging] = useState<KeyChange | null>(null)

  if (!scope) return null
  const project = scope.project.project
  const canManage = scope.project.viewerCan.manageKeys.allowed
  const lastWorkspace = pickWorkspace(
    workspaceKeys.map(({ workspace }) => workspace.slug),
    recentWorkspaces(slugs.org, slugs.project),
  )

  function startRevoke(key: ApiKey, kind: 'whole' | 'scope') {
    revoke.reset()
    revokeScope.reset()
    setRevoking({ key, kind })
  }

  function handleConfirmRevoke() {
    if (!revoking) return
    const mutation = revoking.kind === 'whole' ? revoke : revokeScope
    mutation.mutate(revoking.key.id, { onSuccess: () => setRevoking(null) })
  }

  function handleChangeClose() {
    setChanging(null)
  }

  function handleRevokeOpenChange(open: boolean) {
    if (!open) setRevoking(null)
  }

  const onRevoke = canManage ? (key: ApiKey) => startRevoke(key, 'whole') : undefined
  const onRevokeScope = canManage ? (key: ApiKey) => startRevoke(key, 'scope') : undefined
  const mutError = revoke.error
    ? failureText(revoke.error, 'Couldn’t revoke the key.')
    : failureText(revokeScope.error, 'Couldn’t revoke access.')
  // A failed revoke stays in the dialog, in place of the warning.
  const revokeDescription = revoking && (mutError ?? revokeText(revoking))
  const links = {
    organization: { href: orgPath(slugs.org, 'api-keys'), label: 'Organization keys' },
    ...(lastWorkspace && {
      workspace: {
        href: workspaceSettingsPath({ ...slugs, workspace: lastWorkspace }, 'keys'),
        label: 'In Workspace settings',
      },
    }),
  }

  return (
    <>
      {canManage && (
        <TopBarContent>
          <ShellLink
            href={withNewDialog(projectPagePath(slugs, 'api-keys'), 'key')}
            className={buttonVariants({ size: 'sm' })}
          >
            <Plus aria-hidden="true" />
            New access key
          </ShellLink>
        </TopBarContent>
      )}
      <PageBody>
        <PageIntro
          title="Project access keys"
          description="Keys that work across every workspace in this project."
        />
        <KeyLevelCards current="project" links={links} />
        {mutError && !revoking && <Banner tone="warn">{mutError}</Banner>}
        <KeySection
          query={own}
          caption={`Project keys for ${project.name}`}
          onChange={setChanging}
          onRevoke={onRevoke}
          empty={`No project keys in ${project.name} yet.`}
        >
          {(table, { active }) => (
            <OverviewCard title="Project keys" caption={`${active} active`}>
              {table}
            </OverviewCard>
          )}
        </KeySection>
        {own.data && (
          <KeySection
            query={reaching}
            caption={`Keys that reach ${project.name}`}
            onRevoke={onRevokeScope}
            revokeLabel="Revoke access"
            hideWhenEmpty
          >
            {(table, { total }) => (
              <OverviewCard title="Keys reaching this project" caption={`${total} shared`}>
                {table}
              </OverviewCard>
            )}
          </KeySection>
        )}
        {workspaceKeys.length > 0 && (
          <section className="flex flex-wrap items-center gap-x-4 gap-y-2.5 rounded border border-dashed border-border px-5 py-4">
            <span className="flex min-w-[220px] flex-1 flex-col gap-0.5">
              <h2 className="text-sm font-semibold text-foreground">Workspace keys</h2>
              <span className="text-xs text-muted-foreground">
                Workspace keys are managed in each workspace’s settings
              </span>
            </span>
            <ul className="flex flex-wrap gap-2">
              {workspaceKeys.map(({ workspace, count }) => (
                <li key={workspace.id}>
                  <ShellLink
                    href={workspaceSettingsPath({ ...slugs, workspace: workspace.slug }, 'keys')}
                    className="rounded-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  >
                    <ScopeChip colour={workspace.colour}>
                      {workspace.name} · {count}
                    </ScopeChip>
                  </ShellLink>
                </li>
              ))}
            </ul>
          </section>
        )}
      </PageBody>
      {createOpen && canManage && (
        <CreateKeyDialog
          org={{ slug: slugs.org, name: scope.org.org.name }}
          start="project"
          project={{ slug: slugs.project, name: project.name }}
          onClose={onCloseCreate}
        />
      )}
      {changing && <KeyChangeDialog slugs={slugs} change={changing} onClose={handleChangeClose} />}
      {revoking && (
        <ConfirmDialog
          open
          onOpenChange={handleRevokeOpenChange}
          title={
            revoking.kind === 'scope'
              ? `Revoke access to ${revoking.key.name}?`
              : `Revoke ${revoking.key.name}?`
          }
          description={revokeDescription}
          confirmLabel={revoking.kind === 'scope' ? 'Revoke access' : 'Revoke key'}
          cancelLabel="Keep key"
          variant="destructive"
          onConfirm={handleConfirmRevoke}
          loading={revoke.isPending || revokeScope.isPending}
        />
      )}
    </>
  )
}
