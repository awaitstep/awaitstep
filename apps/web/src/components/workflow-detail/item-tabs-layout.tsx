import { useMemo } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Outlet, useMatches } from '@tanstack/react-router'
import { useQueries } from '../../contexts/api-client-context'
import { isMissing } from '../../lib/workflows/missing-item'
import type { WorkspaceSlugs } from '../../lib/dashboard-paths'
import { useInOtherWorkspace, useItemScopeReady } from '../../lib/workflows/route-scope'
import { PageBody } from '../shell/page-intro'
import { Bone, LoadingRegion } from '../ui/skeletons'
import { WorkspaceLoadError } from '../workspaces/workspace-load-error'
import { ItemTabsProvider } from './item-head-context'
import { ItemHeader, type ItemTab } from './item-header'
import { ItemNotFound } from './item-not-found'

interface ItemTabsLayoutProps {
  slugs: WorkspaceSlugs
  workflowId: string
}

/**
 * A workflow or function's own page in its workspace (`WorkflowDetail`,
 * `FunctionDetail`): its head and tabs, which stay while the tab below them
 * changes. The head and the tab are read side by side; a tab reads only itself.
 */
export function ItemTabsLayout({ slugs, workflowId }: ItemTabsLayoutProps) {
  const queries = useQueries()
  const ready = useItemScopeReady()
  const query = useQuery({ ...queries.itemPage.head(workflowId), enabled: ready })
  const head = query.data
  const inOtherWorkspace = useInOtherWorkspace(head)
  const tab = useOpenTab()
  const tabs = useMemo(() => ({ workflowId, head }), [workflowId, head])

  function handleRetry() {
    void query.refetch()
  }

  // A cached head naming another workspace may be from before a move: wait for the fresh one.
  const misplaced = inOtherWorkspace && !query.isFetching
  if ((!head || misplaced) && query.error && !isMissing(query.error)) {
    return (
      <PageBody>
        <WorkspaceLoadError
          what="this workflow"
          error={query.error}
          onRetry={handleRetry}
          retrying={query.isFetching}
        />
      </PageBody>
    )
  }

  if (misplaced || (!head && query.error)) {
    return (
      <PageBody>
        <ItemNotFound slugs={slugs} workflowId={workflowId} />
      </PageBody>
    )
  }

  const shown = inOtherWorkspace ? undefined : head
  return (
    <PageBody>
      {shown ? (
        <ItemHeader key={shown.id} slugs={slugs} head={shown} tab={tab} />
      ) : (
        <HeadSkeleton />
      )}
      {!inOtherWorkspace && (
        // Another item (a duplicate, the switcher) starts its tab afresh.
        <ItemTabsProvider key={workflowId} value={tabs}>
          <Outlet />
        </ItemTabsProvider>
      )}
    </PageBody>
  )
}

/** The tab the URL opens, as its route declares it. */
function useOpenTab(): ItemTab {
  return useMatches({
    select: (matches) => {
      const page = matches[matches.length - 1]?.staticData.dashboardPage
      if (page?.kind !== 'item') return 'overview'
      return page.page === 'runs' || page.page === 'deployments' ? page.page : 'overview'
    },
  })
}

function HeadSkeleton() {
  return (
    <LoadingRegion label="Loading">
      <div className="flex flex-col gap-3">
        <Bone className="h-7 w-56" />
        <Bone className="h-3 w-72" />
      </div>
      <Bone className="h-8 w-64" />
    </LoadingRegion>
  )
}
