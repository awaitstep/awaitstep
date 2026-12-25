import { useState } from 'react'
import { Info, Pencil, Plus } from 'lucide-react'
import {
  useAccountRemoval,
  useProjectAccounts,
  useRemoveProjectConnection,
  useRenameProjectConnection,
  useReplaceProjectConnectionToken,
  useSetDefaultConnection,
  useSetWorkspaceConnection,
} from '../../data/dashboard/project-connections'
import { orgPath, type ProjectSlugs } from '../../lib/dashboard-paths'
import { failureText, failureLine } from '../../lib/action-toast'
import { useAccountConnecting } from '../connections/account-connecting'
import type {
  ProjectAccount,
  ProjectWorkspaceConnection,
} from '../../types/dashboard/project-connections'
import { Banner } from '../ui/banner'
import { Button } from '../ui/button'
import { ConfirmDialog } from '../ui/confirm-dialog'
import { LoadMoreButton } from '../ui/load-more-button'
import { ShellLink } from '../ui/shell-link'
import { ListCardSkeleton, LoadingRegion } from '../ui/skeletons'
import { Tile } from '../ui/tile'
import { PageBody, PageIntro } from '../shell/page-intro'
import { TopBarContent } from '../navigation/top-bar-slot'
import { TextFieldDialog } from '../org-settings/text-field-dialog'
import { ReplaceTokenDialog, type ReplacedToken } from '../connections/replace-token-dialog'
import { useOAuthStatus, useStartCloudflareOAuth } from '../../data/dashboard/org-settings'
import { useProjectScope } from '../project-settings/use-project-scope'
import { OverviewCard } from '../workspaces/parts/overview-card'
import { WorkspaceLoadError } from '../workspaces/workspace-load-error'
import { AddConnectionDialog, type AddTab } from './add-connection-dialog'
import { ChangeWorkspaceDialog } from './change-workspace-dialog'
import { AccountRow } from './parts/account-row'
import { ConnectionsEmpty } from './parts/connections-empty'
import { WorkspaceDeploys } from './workspace-deploys'
import { accountsCaption } from './project-connections-copy'
import { RemoveAccountBody } from './parts/remove-account-body'

type Overlay =
  | { kind: 'remove' | 'token' | 'rename'; connection: ProjectAccount }
  | { kind: 'workspace'; workspace: ProjectWorkspaceConnection }
  | null

interface ProjectConnectionsPageProps {
  slugs: ProjectSlugs
  /** `?new=connection` opens Add connection, on *In {org}* or (`&tab=new`) *Connect a new account*. */
  adding: AddTab | null
  onAddChange: (open: boolean, tab?: AddTab) => void
}

/**
 * `/{org}/{project}/connections` (`ProjectConnections`, `AttachConnection`,
 * `ProjectConnectionsEmpty`): the Cloudflare accounts the project deploys to,
 * its default, and where each workspace deploys. Read-only below project admin.
 */
export function ProjectConnectionsPage({
  slugs,
  adding,
  onAddChange,
}: ProjectConnectionsPageProps) {
  const scope = useProjectScope(slugs)
  const canManage = scope?.project.viewerCan.manageSettings.allowed === true
  const listed = useProjectAccounts(slugs.org, slugs.project)
  const oauthStatus = useOAuthStatus(canManage)
  const setDefault = useSetDefaultConnection(slugs.org, slugs.project)
  const setWorkspace = useSetWorkspaceConnection(slugs.org, slugs.project)
  const replace = useReplaceProjectConnectionToken(slugs.org, slugs.project)
  const { connect, pasteTokens } = useAccountConnecting()
  const rename = useRenameProjectConnection(slugs.org, slugs.project)
  const remove = useRemoveProjectConnection(slugs.org, slugs.project)
  const startOAuth = useStartCloudflareOAuth()
  const [overlay, setOverlay] = useState<Overlay>(null)
  const removing = overlay?.kind === 'remove' ? overlay.connection.id : null
  const removal = useAccountRemoval(slugs.org, slugs.project, removing)

  if (!scope) return null
  const orgName = scope.org.org.name
  const project = scope.project.project
  const oauthEnabled = oauthStatus.data?.enabled === true

  function handleAdd() {
    onAddChange(true, 'org')
  }

  function handleConnectNew() {
    onAddChange(true, 'new')
  }

  function handleTabChange(tab: AddTab) {
    onAddChange(true, tab)
  }

  function handleCloseAdd() {
    onAddChange(false)
  }

  function handleCloseOverlay() {
    setOverlay(null)
  }

  function open(next: NonNullable<Overlay>) {
    setWorkspace.reset()
    replace.reset()
    rename.reset()
    remove.reset()
    setOverlay(next)
  }

  function actionsFor(connection: ProjectAccount) {
    if (!canManage) return undefined
    return {
      onMakeDefault: () => setDefault.mutate(connection.id),
      onRename: () => open({ kind: 'rename', connection }),
      onReplaceToken: pasteTokens ? () => open({ kind: 'token', connection }) : undefined,
      onReconnect: connect ? () => handleReconnect(connection) : undefined,
      onRemove: () => open({ kind: 'remove', connection }),
    }
  }

  function handleReconnect(connection: ProjectAccount) {
    startOAuth.start({
      org: slugs.org,
      options: { project: slugs.project, connectionId: connection.id },
    })
  }

  function handleChangeWorkspace(workspace: ProjectWorkspaceConnection) {
    open({ kind: 'workspace', workspace })
  }

  function handleConnectWorkspaceAccount() {
    if (overlay?.kind !== 'workspace') return
    startOAuth.start({
      org: slugs.org,
      options: { project: slugs.project, workspaceId: overlay.workspace.workspaceId },
    })
  }

  function handleWorkspaceSubmit(connectionId: string | null) {
    if (overlay?.kind !== 'workspace') return
    setWorkspace.mutate(
      { workspaceId: overlay.workspace.workspaceId, connectionId },
      { onSuccess: handleCloseOverlay },
    )
  }

  function handleReplace(value: ReplacedToken) {
    if (overlay?.kind !== 'token') return
    replace.mutate(
      { connectionId: overlay.connection.id, ...value },
      { onSuccess: handleCloseOverlay },
    )
  }

  function handleRename(name: string) {
    if (overlay?.kind !== 'rename') return
    rename.mutate({ connectionId: overlay.connection.id, name }, { onSuccess: handleCloseOverlay })
  }

  function handleRemoveOpenChange(isOpen: boolean) {
    if (!isOpen) setOverlay(null)
  }

  function handleRemove() {
    if (overlay?.kind !== 'remove') return
    remove.mutate(overlay.connection.id, { onSuccess: handleCloseOverlay })
  }

  function handleRetry() {
    void listed.refetch()
  }

  function handleMore() {
    void listed.fetchNextPage()
  }

  const onUseOrgAccount = canManage ? handleAdd : undefined
  const onConnectNew = canManage && connect ? handleConnectNew : undefined
  const onChangeWorkspace = canManage ? handleChangeWorkspace : undefined

  let body
  if (listed.isError) {
    body = (
      <WorkspaceLoadError
        what="connections"
        error={listed.error}
        onRetry={handleRetry}
        retrying={listed.isFetching}
      />
    )
  } else if (!listed.data) {
    body = (
      <LoadingRegion label="Loading connections">
        <ListCardSkeleton rows={2} trailing={2} />
      </LoadingRegion>
    )
  } else {
    const { rows: connections, totals } = listed.data
    body = (
      <>
        {setDefault.error && (
          <Banner tone="warn">
            {failureLine(setDefault.error, 'Couldn’t change the default account.')}
          </Banner>
        )}
        <OverviewCard title="Connections" caption={totals ? accountsCaption(totals) : undefined}>
          {connections.length === 0 ? (
            <ConnectionsEmpty
              orgName={orgName}
              projectName={project.name}
              availableCount={totals?.addable ?? null}
              onUseOrgAccount={onUseOrgAccount}
              onConnectNew={onConnectNew}
            />
          ) : (
            <ul className="flex flex-col divide-y divide-border">
              {connections.map((connection) => (
                <AccountRow
                  key={connection.id}
                  connection={connection}
                  orgName={orgName}
                  actions={actionsFor(connection)}
                  busy={setDefault.isPending}
                />
              ))}
            </ul>
          )}
          {listed.hasNextPage && (
            <div className="pb-4">
              <LoadMoreButton hasMore loading={listed.isFetchingNextPage} onClick={handleMore} />
            </div>
          )}
          {connections.length > 0 && (
            <div className="flex flex-wrap items-center gap-2 border-t border-border bg-background/40 px-5 py-3.5 text-xs text-muted-foreground">
              <Info className="size-[15px] shrink-0" aria-hidden="true" />
              <span className="min-w-[280px] flex-1">
                Shared accounts are rotated in <b>{orgName}</b>; an account added here belongs to{' '}
                <b>{project.name}</b>.
              </span>
              <ShellLink
                href={orgPath(slugs.org, 'connections')}
                className="font-medium text-status-success "
              >
                {orgName} connections
              </ShellLink>
            </div>
          )}
        </OverviewCard>
      </>
    )
  }

  const removingOwned = overlay?.kind === 'remove' && overlay.connection.scope === 'project'
  const removeTitle =
    overlay?.kind !== 'remove'
      ? ''
      : removingOwned
        ? `Delete ${overlay.connection.name}?`
        : `Remove ${overlay.connection.name} from ${project.name}?`
  const removeBody =
    overlay?.kind === 'remove' &&
    (failureText(remove.error, 'Couldn’t remove the account.') ?? (
      <RemoveAccountBody
        slugs={slugs}
        connection={overlay.connection}
        removal={removal.data}
        unchecked={removal.isError}
        projectName={project.name}
      />
    ))

  return (
    <>
      {canManage && (
        <TopBarContent>
          <Button type="button" size="sm" onClick={handleAdd}>
            <Plus aria-hidden="true" />
            Add connection
          </Button>
        </TopBarContent>
      )}
      <PageBody>
        <PageIntro title="Connections" description={`Providers ${project.name} can deploy to.`} />
        {body}
        <WorkspaceDeploys slugs={slugs} onChange={onChangeWorkspace} />
      </PageBody>
      {canManage && adding && (
        <AddConnectionDialog
          slugs={slugs}
          orgName={orgName}
          projectName={project.name}
          tab={adding}
          onTabChange={handleTabChange}
          onClose={handleCloseAdd}
        />
      )}
      {overlay?.kind === 'workspace' && (
        <ChangeWorkspaceDialog
          slugs={slugs}
          workspace={overlay.workspace}
          error={failureText(setWorkspace.error, 'Couldn’t change where it deploys.')}
          pending={setWorkspace.isPending}
          onConnectNew={oauthEnabled ? handleConnectWorkspaceAccount : undefined}
          connectPending={startOAuth.starting}
          onSubmit={handleWorkspaceSubmit}
          onClose={handleCloseOverlay}
        />
      )}
      {overlay?.kind === 'rename' && (
        <TextFieldDialog
          title={`Rename ${overlay.connection.name}`}
          description="Renames the account in AwaitStep not on Cloudflare."
          leading={
            <Tile tone="info" size="lg">
              <Pencil />
            </Tile>
          }
          label="Name"
          initial={overlay.connection.name}
          submitLabel="Rename"
          error={failureText(rename.error, 'Couldn’t rename the account.')}
          pending={rename.isPending}
          onSubmit={handleRename}
          onClose={handleCloseOverlay}
        />
      )}
      {overlay?.kind === 'token' && (
        <ReplaceTokenDialog
          name={overlay.connection.name}
          description="Paste a new token for this account. It’s checked with Cloudflare, then replaces the old one."
          error={replace.error}
          pending={replace.isPending}
          onSubmit={handleReplace}
          onClose={handleCloseOverlay}
        />
      )}
      {overlay?.kind === 'remove' && (
        <ConfirmDialog
          open
          onOpenChange={handleRemoveOpenChange}
          title={removeTitle}
          description={removeBody}
          confirmLabel={removingOwned ? 'Delete account' : 'Remove'}
          variant="destructive"
          onConfirm={handleRemove}
          loading={remove.isPending || removal.isPending}
        />
      )}
    </>
  )
}
