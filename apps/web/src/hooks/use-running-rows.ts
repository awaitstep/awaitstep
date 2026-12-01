import { useQuery, useQueryClient } from '@tanstack/react-query'
import type { ItemRunStatus } from '@awaitstep/ir'
import { useApi } from '../contexts/api-client-context'
import { itemPageKeys, refreshMovedRuns } from '../lib/workflows/item-page-cache'
import { runningIds, runsMoved } from '../lib/workflows/run-statuses'

const POLL_MS = 5_000

/**
 * While any of a list's rows is going, one request asks about them all; a run
 * that moved on has the list read again. The rows just read are the first answer.
 */
export function useRunningRows(workflowId: string, rows: readonly ItemRunStatus[]): void {
  const api = useApi()
  const queryClient = useQueryClient()
  const ids = runningIds(rows)
  useQuery({
    queryKey: itemPageKeys.runStatuses(workflowId, ids),
    queryFn: async () => {
      const statuses = await api.listItemRunStatuses(workflowId, ids)
      if (runsMoved(rows, ids, statuses)) refreshMovedRuns(queryClient, workflowId)
      return statuses
    },
    initialData: () => rows.filter((row) => ids.includes(row.id)),
    enabled: ids.length > 0,
    staleTime: Infinity,
    gcTime: 0,
    refetchInterval: POLL_MS,
  })
}
