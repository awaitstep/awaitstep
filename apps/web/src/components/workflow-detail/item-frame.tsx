import type { ReactNode } from 'react'
import { isMissing } from '../../lib/workflows/missing-item'
import type { WorkflowSummary } from '../../lib/api-client'
import type { WorkspaceSlugs } from '../../lib/dashboard-paths'
import { useInOtherWorkspace } from '../../lib/workflows/route-scope'
import { PageBody } from '../shell/page-intro'
import { DetailSkeleton, LoadingRegion } from '../ui/skeletons'
import { WorkspaceLoadError } from '../workspaces/workspace-load-error'
import { ItemNotFound } from './item-not-found'
import { useScopedWorkflow } from './use-scoped-workflow'

interface ItemFrameProps {
  slugs: WorkspaceSlugs
  workflowId: string
  children: (workflow: WorkflowSummary) => ReactNode
}

/**
 * An item's pages that head themselves (Deploy 25a, a run 26a): the item, once
 * it is known to be this workspace's. The breadcrumb reads the same answer.
 */
export function ItemFrame({ slugs, workflowId, children }: ItemFrameProps) {
  const query = useScopedWorkflow(workflowId)
  const workflow = query.data
  const inOtherWorkspace = useInOtherWorkspace(workflow)

  function handleRetry() {
    void query.refetch()
  }

  // A cached read naming another workspace may be from before a move: wait for the fresh one.
  if (query.isPending || (inOtherWorkspace && query.isFetching)) {
    return (
      <PageBody>
        <LoadingRegion label="Loading">
          <DetailSkeleton />
        </LoadingRegion>
      </PageBody>
    )
  }

  if ((!workflow || inOtherWorkspace) && query.error && !isMissing(query.error)) {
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

  return (
    <PageBody>
      {!workflow || inOtherWorkspace ? (
        <ItemNotFound slugs={slugs} workflowId={workflowId} />
      ) : (
        children(workflow)
      )}
    </PageBody>
  )
}
