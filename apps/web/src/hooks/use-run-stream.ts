import { useEffect } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import type { RunPageRecord, RunPageSteps } from '@awaitstep/ir'
import { followRunStream, type StreamMode } from '../lib/run-stream'
import { runPageKey, withRecord, withSteps, type HeldRunPage } from '../lib/run-page-cache'
import type { HeldSteps } from '../lib/run-steps-cache'
import { isTerminalRunStatus } from '../lib/run-steps'
import { useApi } from '../contexts/api-client-context'
import { pathSegment } from '../lib/api-path'

/** Once either differs, the run has been read since. */
export interface HeldAtFailure {
  updatedAt: string | undefined
  steps: HeldSteps | undefined
}

interface UseRunStreamOptions {
  workflowId: string
  runId: string
  /** Open the stream only while the run can still change. */
  enabled: boolean
  /** Told what the stream is sending right now. Keep it stable: a new one reopens the stream. */
  onMode: (mode: StreamMode) => void
  /** Told that a read failed, with what the page held then; null once one hasn't. Keep it stable. */
  onReadFailed: (held: HeldAtFailure | null) => void
}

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
 * Follows the run's live event stream, writing what it sends into the page as
 * held, so a caller's own polling can rest while it does. A close, an
 * error or a stall ends that. Only the server's own `timeout` reopens it, and
 * only while the page is in view.
 */
export function useRunStream({
  workflowId,
  runId,
  enabled,
  onMode,
  onReadFailed,
}: UseRunStreamOptions): void {
  const api = useApi()
  const queryClient = useQueryClient()

  useEffect(() => {
    if (!enabled) return
    const controller = new AbortController()
    const { signal } = controller
    const queryKey = runPageKey(workflowId, runId)

    // How many times the stream has written into the page.
    let writes = 0

    /** Writes into the page; a read of it begun before would answer with what was there then. */
    const write = async (update: (held: HeldRunPage | undefined) => HeldRunPage | undefined) => {
      if (signal.aborted) return
      writes += 1
      await queryClient.cancelQueries({ queryKey, exact: true })
      if (signal.aborted) return
      queryClient.setQueryData<HeldRunPage>(queryKey, update)
    }
    const writeRecord = (patch: RunPageRecord) => write((held) => withRecord(held, patch))

    // Whether the steps held are what the stream sent last, rather than read for it.
    let stepsSent = false
    // A record that has ended closes this stream, so it waits for the last of the steps.
    let last: RunPageRecord | null = null
    const settle = async () => {
      const ended = last
      last = null
      if (ended) await writeRecord(ended)
    }
    // One read at a time, and one more after it if it was asked for meanwhile:
    // each would otherwise cancel the last, and a busy run's would never finish.
    let reading: { again: boolean } | null = null
    const read = async (fail: () => void) => {
      if (reading) {
        reading.again = true
        return
      }
      const mine = { again: true }
      reading = mine
      while (mine.again && !signal.aborted) {
        mine.again = false
        const before = writes
        await queryClient.invalidateQueries({ queryKey, exact: true })
        // The record and the steps are one entry: a write of one cancels a read asked
        // for the other, which is then made again.
        if (writes !== before) mine.again = true
        if (queryClient.getQueryState(queryKey)?.status === 'error') fail()
      }
      reading = null
    }

    const take = async (name: string | undefined, data: string, fail: () => void) => {
      if (signal.aborted) return
      switch (name) {
        case 'error': {
          const held = queryClient.getQueryData<HeldRunPage>(queryKey)
          onReadFailed({ updatedAt: held?.run.updatedAt, steps: held?.steps })
          return
        }
        case 'steps': {
          onReadFailed(null)
          const next = JSON.parse(data) as RunPageSteps
          stepsSent = true
          return write((held) => withSteps(held, next))
        }
        case 'record': {
          const patch = JSON.parse(data) as RunPageRecord
          if (isTerminalRunStatus(patch.status)) last = patch
          else {
            last = null
            await writeRecord(patch)
          }
          return
        }
        case 'reload': {
          const { what } = JSON.parse(data) as { what: string }
          if (what === 'steps') stepsSent = false
          else last = null
          // Either part is read with the other: one poll carries both.
          void read(fail)
          return
        }
        case 'done':
          if (last) {
            if (stepsSent) {
              await write(
                (held) =>
                  held && { ...held, steps: held.steps && { ...held.steps, settled: true } },
              )
            }
            return settle()
          }
          // Over without its end having been sent: the page reads it.
          void queryClient.invalidateQueries({ queryKey, exact: true })
      }
    }

    // One event at a time, in the order they came.
    let taking = Promise.resolve()
    followRunStream({
      open: (opened) =>
        fetch(
          api.projectUrl(`/workflows/${pathSegment(workflowId)}/runs/${pathSegment(runId)}/live`),
          { credentials: 'include', signal: opened },
        ),
      onEvent: (event, fail) => {
        taking = taking.then(() => take(event.event, event.data, fail)).catch(fail)
      },
      onMode: (mode) => {
        // A stream left behind says nothing about the one that replaced it.
        if (!signal.aborted) onMode(mode)
      },
      whenVisible,
      signal,
    })
      .catch(() => {
        // Aborted on unmount, or the stream failed: polling remains the floor.
      })
      .then(() => taking)
      .then(settle)

    return () => {
      controller.abort()
      onMode('off')
      onReadFailed(null)
    }
  }, [api, enabled, workflowId, runId, queryClient, onMode, onReadFailed])
}
