import { useState } from 'react'
import { skipToken, useQuery } from '@tanstack/react-query'
import type { RunSummary } from '../lib/api-client'
import { isCallRun } from '../lib/run-call'
import { recordPollInterval, type StreamMode } from '../lib/run-stream'
import { isTerminalRunStatus } from '../lib/run-steps'
import { runKey, runStepsKey, type HeldSteps } from '../lib/run-steps-cache'
import { useApi } from '../contexts/api-client-context'
import { useRunStream, type HeldAtFailure } from './use-run-stream'

export interface RunRecord {
  run: RunSummary | undefined
  isLoading: boolean
  /** The run is a call, read as one: it has no stream. */
  isCall: boolean
  /** What the run's stream is sending right now. */
  stream: StreamMode
  /** The run couldn't be read from its provider, and nothing has moved it since. */
  readFailed: boolean
}

/** One run's record, kept current by its stream, and by polling when that isn't live. */
export function useRunRecord(
  workflowId: string,
  runId: string,
  kind: 'workflow' | 'script',
): RunRecord {
  const api = useApi()
  const [stream, setStream] = useState<StreamMode>('off')
  const [failed, setFailed] = useState<HeldAtFailure | null>(null)
  // Only watched: the steps are read by whoever shows them.
  const { data: steps } = useQuery<HeldSteps>({
    queryKey: runStepsKey(workflowId, runId),
    queryFn: skipToken,
  })
  const { data: run, isLoading } = useQuery({
    queryKey: runKey(workflowId, runId),
    queryFn: () => api.getWorkflowRun(workflowId, runId),
    refetchInterval: (query) => {
      const data = query.state.data
      return recordPollInterval(Boolean(data && !isTerminalRunStatus(data.status)), stream)
    },
  })
  // A function's run is a call; so is a workflow request its own handler answered without starting one.
  const isCall = kind === 'script' || Boolean(run && isCallRun(run))
  useRunStream({
    workflowId,
    runId,
    enabled: Boolean(run && !isCall && !isTerminalRunStatus(run.status)),
    onMode: setStream,
    onReadFailed: setFailed,
  })
  const readFailed = Boolean(
    failed &&
    run &&
    run.updatedAt === failed.updatedAt &&
    steps === failed.steps &&
    !isTerminalRunStatus(run.status),
  )
  return { run, isLoading, isCall, stream, readFailed }
}
