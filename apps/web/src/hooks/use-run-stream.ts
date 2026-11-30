import { useEffect, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { followRunStream } from '../lib/run-stream'
import { useApi } from '../contexts/api-client-context'
import { pathSegment } from '../lib/api-path'

interface UseRunStreamOptions {
  workflowId: string
  runId: string
  /** Open the stream only while the run can still change. */
  enabled: boolean
}

const REFRESH_COALESCE_MS = 250

/** Resolves when the tab is showing (at once if it is), or when the signal aborts. */
function whenVisible(signal: AbortSignal): Promise<void> {
  if (document.visibilityState === 'visible' || signal.aborted) return Promise.resolve()
  return new Promise((resolve) => {
    const settle = () => {
      if (document.visibilityState !== 'visible' && !signal.aborted) return
      document.removeEventListener('visibilitychange', settle)
      signal.removeEventListener('abort', settle)
      resolve()
    }
    document.addEventListener('visibilitychange', settle)
    signal.addEventListener('abort', settle)
  })
}

/**
 * Subscribes to the run's live event stream and refreshes the run + steps
 * queries as events arrive, coalescing bursts into one refetch. The stream
 * only accelerates what the 5s polling already guarantees: a close or an
 * error leaves polling as the floor. Only the server's own `timeout` reopens
 * it, and only while the page is in view.
 *
 * Returns whether a stream is open right now. While one is, the server reads
 * the run at least every 30s and says when it changed, so a caller's own
 * polling of the same data can rest.
 */
export function useRunStream({ workflowId, runId, enabled }: UseRunStreamOptions): boolean {
  const api = useApi()
  const queryClient = useQueryClient()
  const [live, setLive] = useState(false)

  useEffect(() => {
    if (!enabled) return
    const controller = new AbortController()
    let refreshTimer: ReturnType<typeof setTimeout> | undefined

    const scheduleRefresh = () => {
      if (refreshTimer) return
      refreshTimer = setTimeout(() => {
        refreshTimer = undefined
        void queryClient.invalidateQueries({ queryKey: ['workflow-run-steps', workflowId, runId] })
        void queryClient.invalidateQueries({ queryKey: ['workflow-run', workflowId, runId] })
      }, REFRESH_COALESCE_MS)
    }

    followRunStream({
      open: (signal) =>
        fetch(
          api.projectUrl(`/workflows/${pathSegment(workflowId)}/runs/${pathSegment(runId)}/stream`),
          { credentials: 'include', signal },
        ),
      onChange: scheduleRefresh,
      onLive: setLive,
      whenVisible,
      signal: controller.signal,
    }).catch(() => {
      // Aborted on unmount, or the stream failed: polling remains the floor.
    })

    return () => {
      controller.abort()
      if (refreshTimer) clearTimeout(refreshTimer)
      setLive(false)
    }
  }, [api, enabled, workflowId, runId, queryClient])

  return live
}
