import { useQuery } from '@tanstack/react-query'
import { useQueries } from '../../contexts/api-client-context'
import { useItemScopeReady } from '../../lib/workflows/route-scope'

/**
 * Which workflow a workspace URL opens, read through that URL's project. The
 * breadcrumb reads the same answer.
 */
export function useScopedWorkflow(workflowId: string, enabled = true) {
  const queries = useQueries()
  const ready = useItemScopeReady()
  return useQuery({ ...queries.itemPage.place(workflowId), enabled: enabled && ready })
}
