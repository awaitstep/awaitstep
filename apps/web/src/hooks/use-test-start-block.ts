import { useQuery } from '@tanstack/react-query'
import { useQueries } from '../contexts/api-client-context'
import { testRunIsLive } from '../lib/workflows/test-run-toggle'
import type { TestSession } from '../lib/api-client'

const BLOCKED_CHECK_MS = 20_000

interface TestStartBlockOptions {
  workflowId: string
  /** Something is saved and the viewer may run it; otherwise there is another reason already. */
  canStart: boolean
  status: TestSession['status'] | null
  starting: boolean
}

/**
 * Why a test session can't start for the workflow as saved (a binding with no
 * test database), or null. A live session is past that: its panel stays reachable.
 */
export function useTestStartBlock({
  workflowId,
  canStart,
  status,
  starting,
}: TestStartBlockOptions): string | null {
  const queries = useQueries()
  const live = testRunIsLive(status, starting)
  const { data } = useQuery({
    ...queries.itemPage.testStart(workflowId),
    enabled: canStart && !live,
    // The database can be set in another tab or by a teammate. Asked again on the way back to this one,
    // and now and then while it is what holds Test back; a hidden tab doesn't ask.
    staleTime: 0,
    refetchOnWindowFocus: true,
    refetchInterval: (query) => (query.state.data?.blocked ? BLOCKED_CHECK_MS : false),
  })
  return live ? null : (data?.blocked ?? null)
}
