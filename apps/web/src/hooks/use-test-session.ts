import { useCallback, useEffect, useRef, useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useShallow } from 'zustand/react/shallow'
import { actionToast, failureLine } from '../lib/action-toast'
import type { ProcessLogEntry } from '@awaitstep/codegen'
import { ApiError } from '../lib/api-client'
import type { TestSession } from '../lib/api-client'
import {
  instanceLine,
  isFinalInstanceStatus,
  responseLine,
  triggeredInstanceId,
  type InstanceStatusBody,
} from '../lib/ide/session-log'
import { sessionStaleness, type SessionStaleness } from '../lib/ide/session-staleness'
import { instanceViewOf } from '../lib/ide/test-instance'
import { readSseStream, reconnectDelay } from '../lib/sse-stream'
import {
  DEFAULT_PAYLOAD,
  sessionView,
  useTestSessionStore,
  type SessionLogLine,
} from '../stores/test-session-store'
import { useApi } from '../contexts/api-client-context'
import type { AskedTest } from './use-steppy-test'
import { pathSegment } from '../lib/api-path'

/** A session still starting is worth re-reading; a settled one is not. */
const STARTING_POLL_MS = 1_500
/** A trigger that never returns must not hold the UI hostage. */
const TRIGGER_TIMEOUT_MS = 60_000

interface UseTestSessionOptions {
  workflowId: string
  /**
   * The version a session would run: the workflow's current one. The server
   * always starts that, whichever version the editor is showing, so comparing
   * with the viewed version would never clear.
   */
  versionId?: string | null
  /** The editor shows an older version than the one sessions run. */
  viewingOlder?: boolean
  /** `{ path: hash }` of the stored project files now; what the session is compared with. */
  currentHashes?: Readonly<Record<string, string>> | null
  /** Files with unsaved edits; they are never part of a session. */
  unsavedCount?: number
  /** The saved graph's hash now; null when unknown or an older version is shown. */
  graphHash?: string | null
  /** Steppy is starting a session and a run in it: it shows here as one started here would. */
  asked?: AskedTest | null
}

export interface TestSessionState {
  session: TestSession | null
  logs: SessionLogLine[]
  /** The trigger payload text for this workflow; remembered across reloads. */
  payload: string
  /** Why the last trigger attempt was refused (invalid JSON, too large); cleared by an edit. */
  payloadError: string | null
  setPayloadError: (error: string | null) => void
  /** When this tab last asked for a session, for the elapsed seconds of a start. Null before any. */
  startRequestedAt: number | null
  /** Set while that particular action is in flight — they are independent. */
  starting: boolean
  stopping: boolean
  triggering: boolean
  /** How far the session is behind the version and files the editor shows. */
  stale: SessionStaleness
  streamError: string | null
  /** Why the last start, stop or trigger failed; the toast only says that it did. */
  actionError: string | null
  /** The editor shows an older version, but sessions run the current one. */
  viewingOlder: boolean
  /** Resolves true when a session was started (or reused). */
  start: () => Promise<boolean>
  stop: () => Promise<void>
  trigger: (payload: unknown) => Promise<void>
  /** The saved changes "Trigger anyway" accepted for this session; asked again after the next save. */
  acceptedSignature: string | null
  acceptStale: (signature: string) => void
  /** Stops the session and starts a fresh one from the saved files. */
  restart: () => Promise<boolean>
  /** Restarts, waits for the new session to run, then triggers it. */
  restartAndTrigger: (payload: unknown) => Promise<void>
  setPayload: (payload: string) => void
}

export const testSessionKey = (workflowId: string) => ['workflow-test-session', workflowId] as const

/**
 * Owns one workflow's test session.
 *
 * The session record is server state, so it lives in the query cache and is
 * re-read while it is still starting — nothing else would ever move the UI
 * off "Starting…". Everything else the IDE knows about the session (output,
 * last response, the payload being edited) lives in a store outside the dock,
 * so closing the dock cannot discard it or drop the stream.
 */
const NO_HASHES: Readonly<Record<string, string>> = {}
/** How long a restart-and-trigger waits for the new container. */
const RESTART_WAIT_MS = 90_000

export function useTestSession({
  workflowId,
  versionId,
  viewingOlder = false,
  currentHashes = NO_HASHES,
  unsavedCount = 0,
  graphHash = null,
  asked = null,
}: UseTestSessionOptions): TestSessionState {
  const api = useApi()
  const queryClient = useQueryClient()
  const [starting, setStarting] = useState(false)
  const [stopping, setStopping] = useState(false)
  const [triggering, setTriggering] = useState(false)
  const [actionError, setActionError] = useState<string | null>(null)
  const [startRequestedAt, setStartRequestedAt] = useState<number | null>(null)
  // Which saved changes the person already chose to test past. It lives here,
  // not in the Run panel, which unmounts whenever another dock tab is shown.
  const [accepted, setAccepted] = useState<{ sessionId: string; signature: string } | null>(null)

  const { data: session = null } = useQuery({
    queryKey: testSessionKey(workflowId),
    queryFn: () => api.getTestSession(workflowId).then((r) => r.session),
    // Only while it is coming up: a running session reports through its
    // stream, and a finished one does not change again. Pressing Start counts
    // too: the start request answers only once the session runs, but the
    // server reserves the session (and so its id, which Cancel needs) as soon
    // as the files are built, and only a read shows it.
    refetchInterval: (query) =>
      starting || asked || query.state.data?.status === 'starting' ? STARTING_POLL_MS : false,
    retry: false,
  })

  const sessionId = session?.id ?? null
  const view = useTestSessionStore(useShallow((s) => sessionView(s.views, sessionId)))
  const {
    appendLogs,
    appendLocal,
    watchInstance,
    noteInstance,
    setStreamError,
    storePayload,
    storePayloadError,
    reset,
  } = useTestSessionStore(
    useShallow((s) => ({
      appendLogs: s.appendLogs,
      appendLocal: s.appendLocal,
      watchInstance: s.watchInstance,
      noteInstance: s.noteInstance,
      setStreamError: s.setStreamError,
      storePayload: s.setPayload,
      storePayloadError: s.setPayloadError,
      reset: s.reset,
    })),
  )
  const payload = useTestSessionStore((s) => s.payloads[workflowId] ?? DEFAULT_PAYLOAD)
  const payloadError = useTestSessionStore((s) => s.payloadErrors[workflowId] ?? null)

  const setSession = useCallback(
    (next: TestSession | null) => queryClient.setQueryData(testSessionKey(workflowId), next),
    [queryClient, workflowId],
  )
  const refetchSession = useCallback(
    () => queryClient.invalidateQueries({ queryKey: testSessionKey(workflowId) }),
    [queryClient, workflowId],
  )

  /**
   * A status the stream sent for the followed instance, as a line of output.
   * A body with no status (the session does not know the id, say a
   * function's own answer carrying an `instanceId`) ends the following too.
   */
  const showInstance = useCallback(
    (id: string, instanceId: string, body: InstanceStatusBody | null) => {
      const previous = useTestSessionStore.getState().views[id]?.instance
      if (previous?.id !== instanceId) return
      const status = typeof body?.status === 'string' ? body.status : undefined
      const line = body ? instanceLine(body, previous.status, Date.now()) : null
      if (line) appendLocal(id, [line])
      noteInstance(
        id,
        instanceId,
        status,
        status === undefined || isFinalInstanceStatus(status),
        instanceViewOf(body) ?? undefined,
      )
    },
    [appendLocal, noteInstance],
  )

  // The cursor is read inside the stream loop but must not restart it.
  const cursorRef = useRef<string | undefined>(view.cursor)
  cursorRef.current = view.cursor

  const streaming = session?.status === 'running'
  // The instance the last trigger started, while it can still change. The
  // stream reads its status only then: each read is a call to the runner.
  const watchedInstanceId = view.instance && !view.instance.done ? view.instance.id : null

  useEffect(() => {
    if (!sessionId || !streaming) return
    const streamPath = `/test-sessions/${pathSegment(sessionId)}/stream`
    const controller = new AbortController()
    let attempt = 0
    // A stream that ends for good says only that; asking once more gets the
    // session's own reason (the 410 below), e.g. a start on another workflow.
    let ended = false

    async function connect(): Promise<void> {
      while (!controller.signal.aborted) {
        try {
          const params = new URLSearchParams()
          if (cursorRef.current) params.set('after', cursorRef.current)
          if (watchedInstanceId) params.set('instanceId', watchedInstanceId)
          const query = params.size > 0 ? `?${params}` : ''
          const response = await fetch(api.projectUrl(`${streamPath}${query}`), {
            credentials: 'include',
            signal: controller.signal,
          })
          if (response.status === 410 || response.status === 404) {
            if (response.status === 410) {
              const body = (await response.json().catch(() => null)) as { error?: unknown } | null
              if (typeof body?.error === 'string') setActionError(body.error)
            }
            // Gone for good: re-read it so the panel shows no session.
            await refetchSession()
            return
          }
          if (response.status === 401) {
            // Signed out (here or in another tab): retrying only repeats the
            // refusal, and every retry would rewrite persisted state.
            setStreamError(sessionId!, 'Your sign-in ended. Sign in again.')
            return
          }
          if (!response.ok) {
            throw new ApiError('The log stream was refused', response.status, { hasReason: false })
          }

          setStreamError(sessionId!, null)
          let final = false
          let closed = false
          await readSseStream(
            response,
            (event) => {
              if (event.event === 'logs') {
                const page = JSON.parse(event.data) as {
                  entries: ProcessLogEntry[]
                  cursor: string
                }
                appendLogs(sessionId!, page.entries, page.cursor)
                return true
              }
              if (event.event === 'instance' && watchedInstanceId) {
                showInstance(sessionId!, watchedInstanceId, JSON.parse(event.data))
                return true
              }
              if (event.event === 'closed') {
                // `final` is the signal; the wording is for people.
                final = (JSON.parse(event.data) as { final?: boolean }).final === true
                closed = true
                return false
              }
              return true
            },
            controller.signal,
          )

          if (final) {
            if (ended) {
              await refetchSession()
              return
            }
            ended = true
            continue
          }
          if (closed) {
            // The stream expired on schedule — reconnect straight away.
            attempt = 0
            continue
          }
          // Cut off without its close (a proxy, a dropped connection): backing
          // off keeps a stream that keeps ending from reconnecting in a hot loop.
          attempt += 1
          await new Promise((resolve) => setTimeout(resolve, reconnectDelay(attempt)))
        } catch (err) {
          if (controller.signal.aborted) return
          attempt += 1
          // Say so: a stream that dies silently leaves the UI claiming the
          // session is healthy while nothing touches it and it gets reaped.
          setStreamError(sessionId!, failureLine(err, 'Lost the log stream. Retrying…'))
          await new Promise((resolve) => setTimeout(resolve, reconnectDelay(attempt)))
        }
      }
    }

    void connect()
    return () => controller.abort()
  }, [
    api,
    sessionId,
    streaming,
    watchedInstanceId,
    appendLogs,
    showInstance,
    setStreamError,
    refetchSession,
  ])

  // Requests are guarded by refs as well as state: two key presses in one
  // frame both see the same render, and only a ref sees the first.
  const startingRef = useRef(false)
  const stoppingRef = useRef(false)
  const triggeringRef = useRef(false)
  const restartingRef = useRef(false)
  const restartTriggerRef = useRef(false)
  // Stop pressed while a start was still in flight: the start then ends in a
  // 409, which is the answer to that press, not an error.
  const cancelledStartRef = useRef(false)

  const start = useCallback(async () => {
    if (startingRef.current) return false
    startingRef.current = true
    cancelledStartRef.current = false
    setStarting(true)
    setStartRequestedAt(Date.now())
    setActionError(null)
    try {
      const { session: started, reused } = await api.startTestSession(workflowId)
      // A new session starts from nothing; a reused one keeps its cursor, or
      // the server replays every line it has already shown. One already read
      // while it was starting has nothing to forget.
      const known = queryClient.getQueryData<TestSession | null>(testSessionKey(workflowId))
      if (!reused && known?.id !== started.id) reset(started.id)
      setSession(started)
      // Starting can bring the Trigger node's entry files in line on the
      // server (an old stock handlers/fetch.ts); the files on screen follow.
      void queryClient.invalidateQueries({ queryKey: ['workflow-source', workflowId] })
      actionToast.success('Test session started')
      return true
    } catch (err) {
      if (err instanceof ApiError && err.status === 409 && cancelledStartRef.current) {
        // Cancelled on purpose; stop() has already said so and kept the
        // session as stopped, which a re-read would replace with nothing.
        return false
      }
      // The reserved row the polling showed is settled now (failed or stopped).
      void refetchSession()
      setActionError(failureLine(err, 'Couldn’t start the test session.'))
      actionToast.error(failureLine(err, 'Couldn’t start the test session'))
      return false
    } finally {
      startingRef.current = false
      cancelledStartRef.current = false
      setStarting(false)
      // The seconds belong to this request; a session seen starting later,
      // from elsewhere, counts from its own creation.
      setStartRequestedAt(null)
    }
  }, [api, workflowId, queryClient, reset, setSession, refetchSession])

  const stop = useCallback(async () => {
    if (!sessionId || stoppingRef.current) return
    stoppingRef.current = true
    if (startingRef.current) cancelledStartRef.current = true
    setStopping(true)
    setActionError(null)
    try {
      await api.stopTestSession(sessionId)
      // Kept as a stopped session rather than none, so the header and status
      // bar say "stopped" instead of looking as if nothing was ever started.
      setSession(session ? { ...session, status: 'stopped', error: null } : null)
      actionToast.success('Test session stopped')
    } catch (err) {
      // Not swallowed: a failed stop can leave a container running and
      // billing while the UI claims it is gone.
      if (err instanceof ApiError && (err.status === 404 || err.status === 410)) {
        setSession(session ? { ...session, status: 'stopped', error: null } : null)
        actionToast.success('Test session stopped')
      } else {
        setActionError(failureLine(err, 'Couldn’t stop the test session.'))
        actionToast.error(failureLine(err, 'Couldn’t stop the test session'))
        await refetchSession()
      }
    } finally {
      stoppingRef.current = false
      setStopping(false)
    }
  }, [api, sessionId, session, setSession, refetchSession])

  const trigger = useCallback(
    async (payload: unknown) => {
      if (!sessionId || triggeringRef.current) return
      triggeringRef.current = true
      setTriggering(true)
      setActionError(null)
      try {
        const result = await api.triggerTestSession(sessionId, payload, {
          timeoutMs: TRIGGER_TIMEOUT_MS,
        })
        appendLocal(sessionId, [responseLine(result, Date.now())])
        const instanceId = triggeredInstanceId(result)
        if (instanceId) watchInstance(sessionId, instanceId)
        actionToast.success('Run started')
      } catch (err) {
        if (err instanceof ApiError && (err.status === 410 || err.status === 404)) {
          await refetchSession()
        }
        setActionError(failureLine(err, 'Couldn’t reach the test session.'))
        actionToast.error(failureLine(err, 'Couldn’t start the run'))
      } finally {
        triggeringRef.current = false
        setTriggering(false)
      }
    },
    [api, sessionId, appendLocal, watchInstance, refetchSession],
  )

  const restart = useCallback(async (): Promise<boolean> => {
    // A second press while the first is stopping or starting must not stop
    // the session the first one is bringing up.
    if (restartingRef.current) return false
    restartingRef.current = true
    try {
      if (sessionId) {
        // Asked before the stop: a start that would be refused must not cost the session that works.
        // A check that fails says nothing, and the start still answers for itself.
        const check = await api.getItemTestStart(workflowId).catch(() => null)
        if (check?.blocked) {
          setActionError(check.blocked)
          actionToast.error(check.blocked)
          return false
        }
        try {
          await api.stopTestSession(sessionId)
        } catch (err) {
          if (!(err instanceof ApiError && (err.status === 404 || err.status === 410))) {
            actionToast.error(failureLine(err, 'Couldn’t restart the test session'))
            return false
          }
        }
        setSession(null)
      }
      return await start()
    } finally {
      restartingRef.current = false
    }
  }, [api, sessionId, workflowId, setSession, start])

  // A restart-and-trigger outlives neither the workspace nor a newer click.
  const aliveRef = useRef(true)
  useEffect(() => {
    aliveRef.current = true
    return () => {
      aliveRef.current = false
    }
  }, [])

  const restartAndTrigger = useCallback(
    async (payload: unknown) => {
      if (restartTriggerRef.current) return
      restartTriggerRef.current = true
      try {
        const previousId = sessionId
        // A failed stop or start has already said why; triggering the old
        // session here would run exactly the code the person chose to replace.
        if (!(await restart())) return
        const polls = RESTART_WAIT_MS / STARTING_POLL_MS
        let failedReads = 0
        for (let i = 0; i < polls && aliveRef.current; i += 1) {
          const current = await api
            .getTestSession(workflowId)
            .then((r) => r.session)
            .catch(() => undefined)
          if (!aliveRef.current) return
          if (current && current.id !== previousId && current.status === 'running') {
            setSession(current)
            triggeringRef.current = true
            setTriggering(true)
            try {
              const result = await api.triggerTestSession(current.id, payload, {
                timeoutMs: TRIGGER_TIMEOUT_MS,
              })
              appendLocal(current.id, [responseLine(result, Date.now())])
              const instanceId = triggeredInstanceId(result)
              if (instanceId) watchInstance(current.id, instanceId)
              actionToast.success('Run started')
            } catch (err) {
              actionToast.error(failureLine(err, 'Couldn’t start the run'))
            } finally {
              triggeringRef.current = false
              setTriggering(false)
            }
            return
          }
          // A read that failed is a blip, not an answer; a session that ended is.
          if (current === undefined) {
            failedReads += 1
            if (failedReads >= 3) break
          } else if (
            current === null ||
            (current.status !== 'starting' && current.id !== previousId)
          ) {
            break
          }
          await new Promise((resolve) => setTimeout(resolve, STARTING_POLL_MS))
        }
        if (aliveRef.current) {
          actionToast.error('The new test session didn’t start, so nothing ran')
        }
      } finally {
        restartTriggerRef.current = false
      }
    },
    [api, sessionId, restart, workflowId, setSession, appendLocal, watchInstance],
  )

  const acceptStale = useCallback(
    (signature: string) => {
      if (sessionId) setAccepted({ sessionId, signature })
    },
    [sessionId],
  )

  const setPayload = useCallback(
    (next: string) => storePayload(workflowId, next),
    [workflowId, storePayload],
  )
  const setPayloadError = useCallback(
    (error: string | null) => storePayloadError(workflowId, error),
    [workflowId, storePayloadError],
  )

  return {
    session,
    logs: view.logs,
    payload,
    payloadError,
    setPayloadError,
    startRequestedAt: startRequestedAt ?? asked?.since ?? null,
    viewingOlder,
    starting: starting || (asked !== null && session?.status !== 'running'),
    stopping,
    triggering: triggering || asked !== null,
    stale: sessionStaleness({
      session,
      versionId: versionId ?? null,
      currentHashes,
      unsavedCount,
      graphHash,
    }),
    streamError: view.streamError,
    actionError,
    start,
    stop,
    trigger,
    acceptedSignature: accepted && accepted.sessionId === sessionId ? accepted.signature : null,
    acceptStale,
    restart,
    restartAndTrigger,
    setPayload,
  }
}
