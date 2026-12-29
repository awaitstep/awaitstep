import { failureText } from '../../lib/action-toast'
import { useState } from 'react'
import { Plus } from 'lucide-react'
import {
  useRevokeWorkspaceKey,
  useRevokeWorkspaceKeyScope,
  useWorkspaceKeys,
} from '../../data/dashboard/api-keys'
import {
  projectPagePath,
  workspaceSettingsPath,
  type WorkspaceSlugs,
} from '../../lib/dashboard-paths'
import type { ApiKey } from '../../types/dashboard/api-keys'
import type { WorkspaceScope } from '../../types/dashboard/scope'
import { Banner } from '../ui/banner'
import { buttonVariants } from '../ui/button'
import { ConfirmDialog } from '../ui/confirm-dialog'
import { ScopedSection } from '../ui/scoped-section'
import { ShellLink } from '../ui/shell-link'
import { TopBarContent } from '../navigation/top-bar-slot'
import { lastUsedLabel } from '../keys/parts/key-format'
import { KeySection } from '../keys/key-section'
import { CreateKeyDialog } from '../keys/create-key-dialog'
import { KeyChangeDialog } from '../keys/key-change-dialog'
import type { KeyChange } from '../keys/parts/key-row-actions'

interface KeysTabProps {
  slugs: WorkspaceSlugs
  scope: WorkspaceScope
  orgName: string
  projectName: string
  /** `?tab=keys&new=key` opens Create an access key for this workspace. */
  createOpen: boolean
  onCloseCreate: () => void
}

type Revoking = { key: ApiKey; kind: 'whole' | 'scope' }

/**
 * Workspace settings → access keys (`Access`): the keys that live only here, the
 * shared keys that reach several workspaces (each revocable just for this one),
 * and the project keys that work in every workspace.
 */
export function KeysTab({
  slugs,
  scope,
  orgName,
  projectName,
  createOpen,
  onCloseCreate,
}: KeysTabProps) {
  // Shared keys are revocable here, for this workspace only; the project's are
  // managed at the project.
  const own = useWorkspaceKeys(slugs, 'own')
  const shared = useWorkspaceKeys(slugs, 'shared')
  const fromProject = useWorkspaceKeys(slugs, 'project')
  const revoke = useRevokeWorkspaceKey(slugs)
  const revokeScope = useRevokeWorkspaceKeyScope(slugs)
  const [revoking, setRevoking] = useState<Revoking | null>(null)
  const [changing, setChanging] = useState<KeyChange | null>(null)
  const workspace = scope.workspace
  const canManage = scope.viewerCan.manageKeys.allowed

  function startRevoke(key: ApiKey, kind: 'whole' | 'scope') {
    revoke.reset()
    revokeScope.reset()
    setRevoking({ key, kind })
  }

  function handleChangeClose() {
    setChanging(null)
  }

  function handleRevokeOpenChange(open: boolean) {
    if (!open) setRevoking(null)
  }

  function handleConfirm() {
    if (!revoking) return
    const mutation = revoking.kind === 'whole' ? revoke : revokeScope
    mutation.mutate(revoking.key.id, { onSuccess: () => setRevoking(null) })
  }

  const onRevoke = canManage ? (key: ApiKey) => startRevoke(key, 'whole') : undefined
  const onRevokeScope = canManage ? (key: ApiKey) => startRevoke(key, 'scope') : undefined
  const mutError = revoke.error
    ? failureText(revoke.error, 'Couldn’t revoke the key.')
    : failureText(revokeScope.error, 'Couldn’t revoke access.')
  const revokeBody =
    revoking &&
    (mutError ??
      (revoking.kind === 'scope'
        ? `${workspace.name} stops using ${revoking.key.prefix}; the key keeps working for its other workspaces (last used: ${lastUsedLabel(revoking.key.lastUsedAt).toLowerCase()}). This can’t be undone.`
        : `Anything using ${revoking.key.prefix} stops working in ${workspace.name} immediately (last used: ${lastUsedLabel(revoking.key.lastUsedAt).toLowerCase()}). This can’t be undone.`))

  return (
    <>
      {canManage && (
        <TopBarContent>
          <ShellLink
            href={workspaceSettingsPath(slugs, 'keys', 'key')}
            className={buttonVariants({ size: 'sm' })}
          >
            <Plus aria-hidden="true" />
            New workspace key
          </ShellLink>
        </TopBarContent>
      )}
      {mutError && !revoking && <Banner tone="warn">{mutError}</Banner>}
      <KeySection
        query={own}
        caption={`Keys for ${workspace.name} only`}
        onChange={setChanging}
        onRevoke={onRevoke}
        empty={`No keys for ${workspace.name} alone yet.`}
      >
        {(table) => (
          <ScopedSection
            kind="own"
            scopeLabel={`Only in ${workspace.name}`}
            colour={workspace.colour}
            hint="Work in this workspace"
          >
            {table}
          </ScopedSection>
        )}
      </KeySection>
      {own.data && (
        <>
          <KeySection
            query={shared}
            caption={`Keys shared with ${workspace.name}`}
            onRevoke={onRevokeScope}
            revokeLabel="Revoke access"
            hideWhenEmpty
          >
            {(table) => (
              <ScopedSection
                kind="own"
                scopeLabel="Shared across workspaces"
                hint="One key for a set of workspaces"
              >
                {table}
              </ScopedSection>
            )}
          </KeySection>
          <KeySection
            query={fromProject}
            caption="Inherited from the project"
            inherited
            empty={`${projectName} has no project keys.`}
          >
            {(table) => (
              <ScopedSection
                kind="inherited"
                scopeLabel={`From ${projectName}`}
                hint="Work in every workspace in the project"
                manage={{
                  label: 'Manage in the project',
                  href: projectPagePath(slugs, 'api-keys'),
                }}
              >
                {table}
              </ScopedSection>
            )}
          </KeySection>
        </>
      )}
      {createOpen && canManage && (
        <CreateKeyDialog
          org={{ slug: slugs.org, name: orgName }}
          start="workspace"
          project={{ slug: slugs.project, name: projectName }}
          workspace={slugs.workspace}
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
          description={revokeBody}
          confirmLabel={revoking.kind === 'scope' ? 'Revoke access' : 'Revoke key'}
          cancelLabel="Keep key"
          variant="destructive"
          onConfirm={handleConfirm}
          loading={revoke.isPending || revokeScope.isPending}
        />
      )}
    </>
  )
}
