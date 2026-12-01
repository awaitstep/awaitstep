import { useEffect } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { followRunStream } from '../lib/run-stream'
import { useApi } from '../contexts/api-client-context'
import { pathSegment } from '../lib/api-path'

interface UseRunStreamOptions {
  workflowId: string
  runId: string
  /** Open the stream only while the run can still change. */
  enabled: boolean
  /** Told whether a stream is delivering right now. Keep it stable: a new one reopens the stream. */
  onLive: (live: boolean) => void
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
 * queries as events arrive, coalescing bursts into one refetch. While it is
 * live the server reads the run at least every 30s and says when it changed, so
 * a caller's own polling can rest; a close, an error or a stall ends that. Only
 * the server's own `timeout` reopens it, and only while the page is in view.
 */
export function useRunStream({ workflowId, runId, enabled, onLive }: UseRunStreamOptions): void {
  const api = useApi()
  const queryClient = useQueryClient()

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
      onLive: (live) => {
        // A stream left behind says nothing about the one that replaced it.
        if (!controller.signal.aborted) onLive(live)
      },
      whenVisible,
      signal: controller.signal,
    }).catch(() => {
      // Aborted on unmount, or the stream failed: polling remains the floor.
    })

    return () => {
      controller.abort()
      if (refreshTimer) clearTimeout(refreshTimer)
      onLive(false)
    }
  }, [api, enabled, workflowId, runId, queryClient, onLive])
}
