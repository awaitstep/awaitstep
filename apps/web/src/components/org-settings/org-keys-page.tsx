import { useState } from 'react'
import { Plus } from 'lucide-react'
import { useOrgKeys, useRevokeOrgKey } from '../../data/dashboard/api-keys'
import { NoAccessPanel } from '../access/parts/no-access-panel'
import { useLandingProject, useOrgAdmins } from '../../data/dashboard/pickers'
import { orgPath, projectPagePath, withNewDialog } from '../../lib/dashboard-paths'
import { failureText, failureLine } from '../../lib/action-toast'
import type { ApiKey } from '../../types/dashboard/api-keys'
import { Banner } from '../ui/banner'
import { buttonVariants } from '../ui/button'
import { ConfirmDialog } from '../ui/confirm-dialog'
import { ShellLink } from '../ui/shell-link'
import { PageBody, PageIntro } from '../shell/page-intro'
import { recentProjects } from '../navigation/scope-memory'
import { TopBarContent } from '../navigation/top-bar-slot'
import { lastUsedLabel } from '../keys/parts/key-format'
import { KeySection } from '../keys/key-section'
import { KeyLevelCards } from '../keys/parts/key-level-cards'
import { OverviewCard } from '../workspaces/parts/overview-card'
import { useOrgScope } from './use-org-scope'
import { CreateKeyDialog } from '../keys/create-key-dialog'
import { KeyChangeDialog } from '../keys/key-change-dialog'
import type { KeyChange } from '../keys/parts/key-row-actions'

interface OrgKeysPageProps {
  org: string
  /** `?new=key` opens Create an access key at the org level. */
  createOpen: boolean
  onCloseCreate: () => void
}

/** `/{org}/api-keys` (`KeysPage` at org level, the side menu's Access keys): keys for automating the org itself. */
export function OrgKeysPage({ org, createOpen, onCloseCreate }: OrgKeysPageProps) {
  const scope = useOrgScope(org)
  // Organization keys are owners' and admins' (the API refuses anyone else): nobody else asks for them.
  const canSee = scope?.viewerCan.manageSettings.allowed ?? false
  const keys = useOrgKeys(org, { enabled: canSee })
  const admins = useOrgAdmins(org, { enabled: scope !== null && !canSee })
  // Project and workspace keys are made at their project: the last one opened.
  const project = useLandingProject(org, recentProjects(org), { enabled: canSee }).data
  const revoke = useRevokeOrgKey(org)
  const [revoking, setRevoking] = useState<ApiKey | null>(null)
  const [changing, setChanging] = useState<KeyChange | null>(null)

  if (!scope) return null
  const canManage = scope.viewerCan.manageSettings.allowed

  function handleRevoke(key: ApiKey) {
    revoke.reset()
    setRevoking(key)
  }

  function handleChangeClose() {
    setChanging(null)
  }

  function handleRevokeOpenChange(open: boolean) {
    if (!open) setRevoking(null)
  }

  function handleConfirm() {
    if (!revoking) return
    revoke.mutate(revoking.id, { onSuccess: () => setRevoking(null) })
  }

  const onRevoke = canManage ? handleRevoke : undefined
  const links = project
    ? {
        project: {
          href: projectPagePath({ org, project }, 'api-keys'),
          label: 'Project keys',
        },
      }
    : {}
  const revokeBody =
    revoking &&
    (failureText(revoke.error, 'Couldn’t revoke the key.') ??
      `Anything using ${revoking.prefix} stops working immediately (last used: ${lastUsedLabel(revoking.lastUsedAt).toLowerCase()}). This can’t be undone.`)

  let body
  if (!canManage) {
    body = (
      <NoAccessPanel
        title="You can’t see the organization’s access keys"
        why={`They can change ${scope.org.name}’s projects, members and connections, so they’re kept to owners and admins. Project and workspace keys are made from their own settings.`}
        orgName={scope.org.name}
        viewerRole={scope.viewerRole}
        givers={admins.data}
        backHref={orgPath(org)}
      />
    )
  } else {
    body = (
      <KeySection
        query={keys}
        caption={`Organization keys for ${scope.org.name}`}
        onChange={setChanging}
        onRevoke={onRevoke}
        empty={`No organization keys in ${scope.org.name} yet.`}
      >
        {(table, { active }) => (
          <OverviewCard title="Organization keys" caption={`${active} active`}>
            {table}
          </OverviewCard>
        )}
      </KeySection>
    )
  }

  return (
    <>
      {canManage && (
        <TopBarContent>
          <ShellLink
            href={withNewDialog(orgPath(org, 'api-keys'), 'key')}
            className={buttonVariants({ size: 'sm' })}
          >
            <Plus aria-hidden="true" />
            New access key
          </ShellLink>
        </TopBarContent>
      )}
      <PageBody>
        <PageIntro
          title="Organization access keys"
          description="Organization keys manage the organization through the API."
        />
        <KeyLevelCards current="organization" links={links} />
        {revoke.error && !revoking && (
          <Banner tone="warn">{failureLine(revoke.error, 'Couldn’t revoke the key.')}</Banner>
        )}
        {body}
      </PageBody>
      {createOpen && canManage && (
        <CreateKeyDialog
          org={{ slug: org, name: scope.org.name }}
          start="organization"
          onClose={onCloseCreate}
        />
      )}
      {changing && (
        <KeyChangeDialog slugs={{ org }} change={changing} onClose={handleChangeClose} />
      )}
      {revoking && (
        <ConfirmDialog
          open
          onOpenChange={handleRevokeOpenChange}
          title={`Revoke ${revoking.name}?`}
          description={revokeBody}
          confirmLabel="Revoke key"
          cancelLabel="Keep key"
          onConfirm={handleConfirm}
          loading={revoke.isPending}
        />
      )}
    </>
  )
}
