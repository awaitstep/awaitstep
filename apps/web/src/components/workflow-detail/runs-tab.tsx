import { useMemo } from 'react'
import type { ItemRunListRow } from '@awaitstep/ir'
import { useInfiniteQuery } from '@tanstack/react-query'
import { useRunningRows } from '../../hooks/use-running-rows'
import { CircleCheck, Play } from 'lucide-react'
import { CardEmpty } from './parts/card-empty'
import { DeployFor } from './deploy-for'
import { flatPages } from '../../lib/queries'
import { timeAgo } from '../../lib/time'
import { useWorkflowLinks } from '../../lib/workflows/detail-links'
import { useItemScopeReady } from '../../lib/workflows/route-scope'
import { RouterShellLink } from '../navigation/router-shell-link'
import { tookLabel } from '../runs/run-format'
import { DataTable, type DataColumn } from '../ui/data-table'
import { LoadMoreButton } from '../ui/load-more-button'
import { ListCardSkeleton, LoadingRegion } from '../ui/skeletons'
import {
  SegmentedTab,
  SegmentedTabList,
  SegmentedTabPanel,
  SegmentedTabs,
} from '../ui/segmented-tabs'
import { StatusPill } from '../ui/status-pill'
import { WorkspaceLoadError } from '../workspaces/workspace-load-error'
import { neverDeployed, useItemTabs } from './item-head-context'
import { runResult } from '../../data/dashboard/api/runs'
import { runDurationMs } from './run-result'
import { useQueries } from '../../contexts/api-client-context'

/**
 * A workflow's Runs tab (`WorkflowDetail`): All or Failed, each Result · Run ·
 * Version · Took · Started, newest first.
 */
export function RunsTab() {
  const queries = useQueries()
  const { workflowId, head } = useItemTabs()
  const ready = useItemScopeReady()
  // Whether it ever ran; the All list reads the same, so it is one request.
  const query = useInfiniteQuery({ ...queries.itemPage.runs(workflowId), enabled: ready })
  const runs = flatPages(query.data)
  const day = query.data?.pages[0]?.first?.day

  function handleRetry() {
    void query.refetch()
  }

  // Until the head says the item is this workspace's, nothing of it is drawn.
  if (query.isPending || !head) {
    return (
      <LoadingRegion label="Loading runs">
        <ListCardSkeleton rows={6} trailing={4} tile={false} />
      </LoadingRegion>
    )
  }

  if (!query.data) {
    return (
      <WorkspaceLoadError
        what="its runs"
        error={query.error}
        onRetry={handleRetry}
        retrying={query.isFetching}
      />
    )
  }

  if (runs.length === 0) {
    return (
      <section className="flex flex-col gap-3">
        <div className="flex items-baseline gap-2.5">
          <h2 className="text-sm font-semibold text-foreground">Runs</h2>
          <span className="text-xs text-muted-foreground">None yet</span>
        </div>
        <div className="rounded border border-border bg-card">
          <CardEmpty
            className="max-w-xs mx-auto"
            icon={<Play />}
            title="No runs yet"
            body="A run shows up here when it’s started from AwaitStep or the API."
            action={neverDeployed(head) ? <DeployFor /> : undefined}
          />
        </div>
      </section>
    )
  }

  return (
    <section className="flex flex-col gap-3">
      <div className="flex items-baseline gap-2.5">
        <h2 className="text-sm font-semibold text-foreground">Runs</h2>
        {day && (
          <span className="text-xs text-muted-foreground">
            {day.all} in the last 24h · {day.failed} failed
          </span>
        )}
      </div>
      <SegmentedTabs defaultValue="all" className="flex flex-col gap-3">
        <SegmentedTabList aria-label="Which runs">
          <SegmentedTab value="all">All</SegmentedTab>
          <SegmentedTab value="failed">Failed</SegmentedTab>
        </SegmentedTabList>
        {/* An inactive panel is not drawn: Failed is read when it opens. */}
        <SegmentedTabPanel value="all">
          <RunsTable workflowId={workflowId} />
        </SegmentedTabPanel>
        <SegmentedTabPanel value="failed">
          <RunsTable workflowId={workflowId} failed />
        </SegmentedTabPanel>
      </SegmentedTabs>
    </section>
  )
}

/** One tab's runs: all of them, or only those that failed. */
function RunsTable({ workflowId, failed }: { workflowId: string; failed?: boolean }) {
  const queries = useQueries()
  const links = useWorkflowLinks(workflowId)
  const query = useInfiniteQuery(queries.itemPage.runs(workflowId, failed))
  const runs = flatPages(query.data)
  const columns = useMemo(() => runColumns(links.run), [links])

  // Running rows follow their run until it ends.
  useRunningRows(workflowId, runs)

  function handleRetry() {
    void query.refetch()
  }

  if (query.isPending) {
    return (
      <LoadingRegion label={failed ? 'Loading failed runs' : 'Loading runs'}>
        <ListCardSkeleton rows={6} trailing={4} tile={false} />
      </LoadingRegion>
    )
  }

  if (!query.data) {
    return (
      <WorkspaceLoadError
        what={failed ? 'its failed runs' : 'its runs'}
        error={query.error}
        onRetry={handleRetry}
        retrying={query.isFetching}
      />
    )
  }

  if (failed && runs.length === 0) {
    return (
      <div className="rounded border border-border bg-card">
        <CardEmpty
          className="max-w-xs mx-auto"
          icon={<CircleCheck />}
          title="No failed runs"
          body="A run that errors or is stopped shows up here."
        />
      </div>
    )
  }

  return (
    <DataTable
      caption={failed ? 'Failed runs of this workflow' : 'Runs of this workflow'}
      columns={columns}
      rows={runs}
      getRowKey={(run) => run.id}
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
  )
}

function runColumns(runHref: (runId: string) => string): DataColumn<ItemRunListRow>[] {
  return [
    {
      id: 'result',
      header: 'Result',
      width: '120px',
      cell: (run) => <StatusPill status={runResult(run.status)} />,
    },
    {
      id: 'run',
      header: 'Run',
      cell: (run) => (
        <RouterShellLink
          href={runHref(run.id)}
          className="truncate font-mono text-xs text-foreground "
        >
          {run.id}
        </RouterShellLink>
      ),
    },
    {
      id: 'version',
      header: 'Version',
      width: '100px',
      cell: (run) => (
        <span className="text-muted-foreground">{run.version ? `v${run.version}` : '—'}</span>
      ),
    },
    {
      id: 'took',
      header: 'Took',
      width: '90px',
      cell: (run) => <span className="text-muted-foreground">{tookLabel(runDurationMs(run))}</span>,
    },
    {
      id: 'started',
      header: 'Started',
      width: '150px',
      cell: (run) => <span className="text-muted-foreground">{timeAgo(run.createdAt)}</span>,
    },
  ]
}
