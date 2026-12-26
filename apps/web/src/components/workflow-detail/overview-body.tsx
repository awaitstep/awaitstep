import { useQuery } from '@tanstack/react-query'
import { useWorkflowLinks } from '../../lib/workflows/detail-links'
import { useItemScopeReady } from '../../lib/workflows/route-scope'
import { ListCardSkeleton, LoadingRegion } from '../ui/skeletons'
import { WorkspaceLoadError } from '../workspaces/workspace-load-error'
import { neverDeployed, useItemTabs } from './item-head-context'
import { RecentRunsCard } from './parts/recent-runs-card'
import { StatusBand } from './parts/status-band'
import { VersionsSection } from './versions-section'
import { useQueries } from '../../contexts/api-client-context'
import { useEditorAccess } from '../../contexts/editor-scope-context'
import { EditorExtensions } from '../../extensions/editor-extensions'

/**
 * A workflow's or function's Overview (`WorkflowDetail` 24a, `WorkflowDraft`
 * 24f): the band, then Versions and Recent runs. Both kinds read the same. The
 * Versions card reads itself, beside the rest.
 */
export function OverviewBody() {
  const queries = useQueries()
  const { workflowId, head } = useItemTabs()
  const ready = useItemScopeReady()
  const links = useWorkflowLinks(workflowId)
  const { canDeploy } = useEditorAccess()
  const query = useQuery({ ...queries.itemPage.overview(workflowId), enabled: ready })
  const overview = query.data

  function handleRetry() {
    void query.refetch()
  }

  // Redeploy what that account runs: the deploy then bundles the latest Library
  // code. None where a deploy would be refused.
  function redeployHref(accountId: string): string | undefined {
    const there = overview?.live.find((l) => l.accountId === accountId)
    if (!there?.redeployable) return undefined
    return there.versionId ? links.deployVersion(there.versionId, accountId) : links.deploy
  }

  // Until the head says the item is this workspace's, nothing of it is drawn.
  const loading = query.isPending || !head
  const failed = !loading && !overview
  return (
    <>
      {loading && (
        <LoadingRegion label="Loading the overview">
          <ListCardSkeleton rows={2} trailing={2} tile={false} />
        </LoadingRegion>
      )}
      {failed && (
        <WorkspaceLoadError
          what="its overview"
          error={query.error}
          onRetry={handleRetry}
          retrying={query.isFetching}
        />
      )}
      {!loading && overview && (
        <StatusBand
          workflowId={workflowId}
          dropped={overview.dropped}
          notCallable={overview.notCallable}
          live={overview.live}
          latest={overview.latest}
          runs24h={overview.runs24h}
          ranEver={overview.ranEver}
          took={overview.took}
          libraryUpdates={overview.libraryUpdates}
          {...(canDeploy && { redeployHref })}
        />
      )}
      <div className="flex flex-wrap items-stretch gap-4">
        <div className="flex min-w-0 basis-[420px] grow-[1.3] flex-col [&>*]:flex-1">
          <VersionsSection />
        </div>
        {!failed && (
          <div className="flex min-w-0 basis-[320px] grow flex-col [&>*]:flex-1">
            {!loading && overview ? (
              <RecentRunsCard
                runs={overview.recent}
                neverDeployed={neverDeployed(head)}
                runsHref={links.runs}
                runHref={links.run}
              />
            ) : (
              <LoadingRegion label="Loading recent runs">
                <ListCardSkeleton rows={4} trailing={2} tile={false} />
              </LoadingRegion>
            )}
          </div>
        )}
      </div>
      {/* Below the cards: its lists (schedules) grow, and would push them down. */}
      {head && (
        <EditorExtensions
          slot="workflow.overview"
          workflowId={workflowId}
          canEdit={canDeploy}
          kind={head.kind}
        />
      )}
    </>
  )
}
