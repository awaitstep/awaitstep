import { useMemo, useState } from 'react'
import { useInfiniteQuery } from '@tanstack/react-query'
import { ChevronRight, Rocket } from 'lucide-react'
import type { ItemDeploymentRow, ItemLiveDeployment } from '@awaitstep/ir'
import { CardEmpty } from './parts/card-empty'
import { useEditorAccess } from '../../contexts/editor-scope-context'
import { DeployFor } from './deploy-for'
import { flatPages } from '../../lib/queries'
import { timeAgo } from '../../lib/time'
import { useWorkflowLinks } from '../../lib/workflows/detail-links'
import { Badge } from '../ui/badge'
import { Button } from '../ui/button'
import { plural } from '../../lib/plural'
import { DeployLink } from './parts/deploy-link'
import { DeploymentDrawer } from './deployment-drawer'
import { cancellable, deploymentState, isRunning, rollBackFor } from './deployment-rollback'
import { useCancelDeploy } from '../../hooks/use-cancel-deploy'
import { ABOVE_LINK, STRETCHED_LINK } from '../ui/linked-row'
import { DataTable, type DataColumn } from '../ui/data-table'
import { LoadMoreButton } from '../ui/load-more-button'
import { ListCardSkeleton, LoadingRegion } from '../ui/skeletons'
import { Tile } from '../ui/tile'
import { useQueries } from '../../contexts/api-client-context'
import { useItemScopeReady } from '../../lib/workflows/route-scope'
import { WorkspaceLoadError } from '../workspaces/workspace-load-error'
import { neverDeployed, useItemTabs } from './item-head-context'

const RUNNING_REFRESH_MS = 3_000

/**
 * A workflow's Deployments (`WorkflowDeployments`): what is live on each
 * account, the history (taken-down rows included), Roll back to a row's account.
 */
export function DeploymentsTab() {
  const queries = useQueries()
  const { workflowId, head } = useItemTabs()
  const ready = useItemScopeReady()
  const links = useWorkflowLinks(workflowId)
  const { canDeploy } = useEditorAccess()
  const query = useInfiniteQuery({
    ...queries.itemPage.deployments(workflowId),
    enabled: ready,
    // A deploy that is still running settles within minutes: read it again
    // until it has, so its row (and a cancel's) doesn't stay stale.
    refetchInterval: (q) =>
      flatPages(q.state.data).some((d) => isRunning(d.status)) ? RUNNING_REFRESH_MS : false,
  })
  const deployments = flatPages(query.data)
  const cancel = useCancelDeploy(workflowId)
  const cancellingId = cancel.isPending ? (cancel.variables ?? null) : null
  const first = query.data?.pages[0]?.first
  const rollBackHref = canDeploy ? links.deployVersion : undefined
  const [openId, setOpenId] = useState<string | null>(null)
  // The last row opened stays in the drawer while it slides shut.
  const [shownId, setShownId] = useState<string | null>(null)
  const columns = useMemo(
    () =>
      historyColumns({
        rollBackHref,
        // State setters are stable: the columns needn't change with them.
        onOpen: (deploymentId) => {
          setOpenId(deploymentId)
          setShownId(deploymentId)
        },
        onCancel: canDeploy ? cancel.mutate : undefined,
        cancellingId,
      }),
    [rollBackHref, canDeploy, cancel.mutate, cancellingId],
  )
  const shown = deployments.find((d) => d.id === shownId) ?? null
  const shownState = shown ? deploymentState(shown) : null
  const shownRollBack = shown ? rollBackFor(shown, rollBackHref) : null

  function handleCloseDrawer() {
    setOpenId(null)
  }

  function handleRetry() {
    void query.refetch()
  }

  // Until the head says the item is this workspace's, nothing of it is drawn.
  if (query.isPending || !head) {
    return (
      <LoadingRegion label="Loading deployments">
        <ListCardSkeleton rows={4} trailing={3} tile={false} />
      </LoadingRegion>
    )
  }

  if (!query.data) {
    return (
      <WorkspaceLoadError
        what="its deployments"
        error={query.error}
        onRetry={handleRetry}
        retrying={query.isFetching}
      />
    )
  }

  if (deployments.length === 0) {
    // With runs but no rows, its deploys went with a takedown from before rows were kept.
    const never = neverDeployed(head)
    return (
      <div className="rounded border border-border bg-card">
        <CardEmpty
          icon={<Rocket />}
          title={never ? 'Never deployed' : 'Not deployed'}
          body={
            never
              ? 'Who deployed what, and rollback, appear here after the first deploy.'
              : 'It was taken down. Deploy it again to see who deployed what, and roll back here.'
          }
          action={<DeployFor />}
        />
      </div>
    )
  }

  return (
    <div className="flex flex-col gap-4">
      {first?.live.map((l) => (
        <LiveCard key={l.accountId} live={l} />
      ))}
      <section className="flex flex-col gap-3">
        <div className="flex items-baseline gap-2.5">
          <h2 className="text-sm font-semibold text-foreground">History</h2>
          <span className="text-xs text-muted-foreground">
            {query.hasNextPage ? 'Newest first' : plural(deployments.length, 'deploy')}
          </span>
        </div>
        <DataTable
          caption="Deployments of this workflow"
          columns={columns}
          rows={deployments}
          getRowKey={(d) => d.id}
          linkedRows
          minWidth="640px"
          footer={
            query.hasNextPage ? (
              <LoadMoreButton
                hasMore
                loading={query.isFetchingNextPage}
                onClick={() => void query.fetchNextPage()}
              />
            ) : undefined
          }
        />
        <p className="text-xs text-muted-foreground">
          Rolling back redeploys that version to the same account.
        </p>
      </section>
      <DeploymentDrawer
        workflowId={workflowId}
        open={openId !== null}
        deployment={shown}
        state={shownState}
        rollBack={shownRollBack}
        onClose={handleCloseDrawer}
      />
    </div>
  )
}

interface LiveCardProps {
  live: ItemLiveDeployment
}

function LiveCard({ live }: LiveCardProps) {
  const title = [
    live.version !== null ? `v${live.version}` : 'Live version',
    `on ${live.account}`,
  ].join(' ')
  const by = live.deployedByName ? `deployed by ${live.deployedByName}, ` : 'deployed '
  return (
    <section className="flex flex-wrap items-center gap-4 rounded border border-status-success/30 bg-card px-5 py-4">
      <Tile tone="ok">
        <Rocket />
      </Tile>
      <div className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className="flex flex-wrap items-center gap-2 text-sm font-semibold text-foreground">
          {title}
          <Badge variant="success">Live</Badge>
          {/* A dropped account still runs it; it just can't be deployed to again. */}
          {live.dropped && <Badge variant="neutral">Not this project’s any more</Badge>}
        </span>
        <span className="truncate text-xs text-muted-foreground">
          {`${by}${timeAgo(live.deployedAt)}`}
        </span>
      </div>
    </section>
  )
}

interface HistoryColumnsOptions {
  /** Left out for someone who can't deploy: no Roll back. */
  rollBackHref?: (versionId: string, connectionId?: string) => string
  /** Opens a row's details (24h). */
  onOpen: (deploymentId: string) => void
  /** Cancels a running deploy; left out for someone who can't deploy. */
  onCancel?: (deploymentId: string) => void
  /** The row whose cancel is being asked for right now. */
  cancellingId: string | null
}

function historyColumns({
  rollBackHref,
  onOpen,
  onCancel,
  cancellingId,
}: HistoryColumnsOptions): DataColumn<ItemDeploymentRow>[] {
  return [
    {
      id: 'version',
      header: 'Version',
      width: '150px',
      cell: (d) => <VersionCell deployment={d} onOpen={onOpen} />,
    },
    {
      id: 'account',
      header: 'Account',
      cell: (d) => <span className="truncate text-muted-foreground">{d.account ?? '—'}</span>,
    },
    {
      id: 'by',
      header: 'By',
      width: '150px',
      cell: (d) => <span className="truncate text-muted-foreground">{d.createdByName ?? '—'}</span>,
    },
    {
      id: 'when',
      header: 'When',
      width: '150px',
      cell: (d) => (
        <span className="whitespace-nowrap text-muted-foreground">{timeAgo(d.createdAt)}</span>
      ),
    },
    {
      id: 'action',
      header: '',
      width: '130px',
      cell: (d) => {
        const rollBack = rollBackFor(d, rollBackHref)
        return (
          <span className="flex items-center justify-end gap-2">
            {onCancel && (cancellable(d) || d.status === 'cancelling') && (
              <span className={ABOVE_LINK}>
                <CancelButton
                  deploymentId={d.id}
                  pending={d.status === 'cancelling' || cancellingId === d.id}
                  onCancel={onCancel}
                />
              </span>
            )}
            {rollBack && (
              <span className={ABOVE_LINK}>
                <DeployLink
                  href={rollBack.href}
                  label={rollBack.label}
                  blockedReason={rollBack.blockedReason}
                />
              </span>
            )}
            <ChevronRight aria-hidden="true" className="size-3.5 text-muted-foreground" />
          </span>
        )
      },
    },
  ]
}

function VersionCell({
  deployment: d,
  onOpen,
}: {
  deployment: ItemDeploymentRow
  onOpen: (deploymentId: string) => void
}) {
  // The row carries its version's number, however far back it is.
  const version = d.version != null ? `v${d.version}` : '—'
  // One name a row, even for the same version twice: what, where and when.
  const label = [
    `Details for ${d.version != null ? version : 'a deleted version'}`,
    d.account ? `on ${d.account}` : null,
    timeAgo(d.createdAt),
  ]
    .filter(Boolean)
    .join(', ')

  function handleOpen() {
    onOpen(d.id)
  }

  return (
    <span className="flex items-center gap-2">
      <Button
        type="button"
        variant="link"
        onClick={handleOpen}
        aria-label={label}
        className={`h-auto p-0 font-mono text-sm text-foreground ${STRETCHED_LINK}`}
      >
        {version}
      </Button>
      {d.live && <Badge variant="success">Live</Badge>}
      {d.status === 'taken_down' && <Badge variant="neutral">Taken down</Badge>}
      {d.status === 'failed' && <Badge variant="error">Failed</Badge>}
      {(d.status === 'deploying' || d.status === 'uploading') && (
        <Badge variant="warning">Deploying</Badge>
      )}
      {d.status === 'cancelling' && <Badge variant="warning">Cancelling</Badge>}
      {d.status === 'cancelled' && <Badge variant="neutral">Cancelled</Badge>}
    </span>
  )
}

function CancelButton({
  deploymentId,
  pending,
  onCancel,
}: {
  deploymentId: string
  /** Asked for, here or elsewhere: the deploy is stopping. */
  pending: boolean
  onCancel: (deploymentId: string) => void
}) {
  function handleCancel() {
    onCancel(deploymentId)
  }

  return (
    <Button type="button" variant="outline" size="sm" disabled={pending} onClick={handleCancel}>
      {pending ? 'Cancelling…' : 'Cancel'}
    </Button>
  )
}
