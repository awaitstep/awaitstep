import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import type { RunSummary } from '../lib/api-client'
import { isCallRun } from '../lib/run-call'
import { recordPollInterval } from '../lib/run-stream'
import { isTerminalRunStatus } from '../lib/run-steps'
import { useApi } from '../contexts/api-client-context'
import { useRunStream } from './use-run-stream'

export interface RunRecord {
  run: RunSummary | undefined
  isLoading: boolean
  /** The run is a call, read as one: it has no stream. */
  isCall: boolean
  /** The run's stream is delivering right now. */
  streaming: boolean
}

/** One run's record, kept current by its stream, and by polling when that isn't live. */
export function useRunRecord(
  workflowId: string,
  runId: string,
  kind: 'workflow' | 'script',
): RunRecord {
  const api = useApi()
  const [streaming, setStreaming] = useState(false)
  const { data: run, isLoading } = useQuery({
    queryKey: ['workflow-run', workflowId, runId],
    queryFn: () => api.getWorkflowRun(workflowId, runId),
    refetchInterval: (query) => {
      const data = query.state.data
      return recordPollInterval(Boolean(data && !isTerminalRunStatus(data.status)), streaming)
    },
  })
  // A function's run is a call; so is a workflow request its own handler answered without starting one.
  const isCall = kind === 'script' || Boolean(run && isCallRun(run))
  useRunStream({
    workflowId,
    runId,
    enabled: Boolean(run && !isCall && !isTerminalRunStatus(run.status)),
    onLive: setStreaming,
  })
  return { run, isLoading, isCall, streaming }
}
