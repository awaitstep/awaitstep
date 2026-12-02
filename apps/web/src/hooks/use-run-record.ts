import { useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { RUN_POLL_MS, stepsPollInterval, type StreamMode } from '../lib/run-stream'
import { isTerminalRunStatus } from '../lib/run-steps'
import { runPageKey, withState, type HeldRunPage } from '../lib/run-page-cache'
import { useApi } from '../contexts/api-client-context'
import { useRunStream, type HeldAtFailure } from './use-run-stream'

export interface RunRecord {
  /** The run, its steps and its graph, as read once and kept current since. */
  page: HeldRunPage | undefined
  isLoading: boolean
  /** What the run's stream is sending right now. */
  stream: StreamMode
  /** The run couldn't be read from its provider, and nothing has moved it since. */
  readFailed: boolean
}

/**
 * One run's page: read whole once, then kept current by its stream, and by
 * polling what moves when that isn't live. A call is read once and has no stream.
 */
export function useRunRecord(workflowId: string, runId: string): RunRecord {
  const api = useApi()
  const queryClient = useQueryClient()
  const [stream, setStream] = useState<StreamMode>('off')
  const [failed, setFailed] = useState<HeldAtFailure | null>(null)
  const queryKey = runPageKey(workflowId, runId)
  const { data: page, isLoading } = useQuery({
    queryKey,
    queryFn: async () => {
      const held = queryClient.getQueryData<HeldRunPage>(queryKey)
      // What it opened on does not change: after that, only what moves is read.
      if (!held || held.run.isCall) return api.getRunPage(workflowId, runId)
      const state = await api.getRunPageState(workflowId, runId)
      return withState(queryClient.getQueryData<HeldRunPage>(queryKey) ?? held, state)
    },
    refetchInterval: (query) => {
      const held = query.state.data
      if (!held) return false
      const active = !isTerminalRunStatus(held.run.status)
      // A call still being answered has no stream: it is read again until it is.
      if (held.run.isCall) return active ? RUN_POLL_MS : false
      return stepsPollInterval({
        endedAt: active ? null : held.run.updatedAt,
        mode: stream,
        unsettled: Boolean(held.steps?.behind || held.steps?.unavailable),
      })
    },
  })
  const run = page?.run
  useRunStream({
    workflowId,
    runId,
    enabled: Boolean(run && !run.isCall && !isTerminalRunStatus(run.status)),
    onMode: setStream,
    onReadFailed: setFailed,
  })
  const readFailed = Boolean(
    failed &&
    run &&
    run.updatedAt === failed.updatedAt &&
    page.steps === failed.steps &&
    !isTerminalRunStatus(run.status),
  )
  return { page, isLoading, stream, readFailed }
}
