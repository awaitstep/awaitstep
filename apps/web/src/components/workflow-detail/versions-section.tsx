import { useInfiniteQuery } from '@tanstack/react-query'
import { useQueries } from '../../contexts/api-client-context'
import { useEditorAccess } from '../../contexts/editor-scope-context'
import { flatPages } from '../../lib/queries'
import { useWorkflowLinks } from '../../lib/workflows/detail-links'
import { useItemScopeReady } from '../../lib/workflows/route-scope'
import { ListCardSkeleton, LoadingRegion } from '../ui/skeletons'
import { WorkspaceLoadError } from '../workspaces/workspace-load-error'
import { useItemTabs } from './item-head-context'
import { VersionsCard } from './parts/versions-card'

/** The Overview's Versions, read on their own. */
export function VersionsSection() {
  const queries = useQueries()
  const { workflowId, head } = useItemTabs()
  const ready = useItemScopeReady()
  const links = useWorkflowLinks(workflowId)
  const { canDeploy } = useEditorAccess()
  const query = useInfiniteQuery({ ...queries.itemPage.versions(workflowId), enabled: ready })

  function handleRetry() {
    void query.refetch()
  }

  function handleMore() {
    void query.fetchNextPage()
  }

  function versionHref(versionId: string): string {
    return links.editor('canvas', { version: versionId })
  }

  if (query.isPending || !head) {
    return (
      <LoadingRegion label="Loading versions">
        <ListCardSkeleton rows={4} trailing={2} tile={false} />
      </LoadingRegion>
    )
  }

  if (!query.data) {
    return (
      <WorkspaceLoadError
        what="its versions"
        error={query.error}
        onRetry={handleRetry}
        retrying={query.isFetching}
      />
    )
  }

  return (
    <VersionsCard
      versionHref={versionHref}
      deployHref={canDeploy ? links.deployVersion : undefined}
      versions={flatPages(query.data)}
      hasMore={query.hasNextPage}
      loadingMore={query.isFetchingNextPage}
      onLoadMore={handleMore}
    />
  )
}
