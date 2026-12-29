import { useEffect, useMemo } from 'react'
import { useQuery } from '@tanstack/react-query'
import type { Edge as IREdge } from '@awaitstep/ir'
import { useApi } from '../contexts/api-client-context'
import { runStatus } from '../lib/assistant/followed-test'
import { isFinalInstanceStatus } from '../lib/ide/session-log'
import { runStepOf } from '../lib/ide/test-instance'
import { graphShapeOf, mapRunStepsToNodeStatuses } from '../lib/run-steps'
import { useCanvasLayoutStore } from '../stores/canvas-layout-store'
import { useRunOverlayStore } from '../stores/run-overlay-store'
import { sessionView, useTestSessionStore } from '../stores/test-session-store'
import { useWorkflowStore } from '../stores/workflow-store'
import { useIrNodes } from './use-ir-nodes'
import { testSessionKey } from './use-test-session'

interface FollowedTest {
  /** Null while its session is not the one running: nothing more comes of it here. */
  status: string | null
  /** The event it waits for. */
  waitsFor: string | null
}

/** Of a followed test, only how it stands: as `useFollowedTest`, which reads it, has it. */
export function useTestStatus(
  test: { workflowId: string; sessionId: string; instanceId: string } | null,
): string | null {
  const { data: session } = useQuery<{ id: string; status: string } | null>({
    queryKey: testSessionKey(test?.workflowId ?? ''),
    enabled: false,
  })
  const running = test !== null && session?.id === test.sessionId && session.status === 'running'
  // Only the word: the session's log lines must not draw the page again.
  return useTestSessionStore((s) => {
    if (!test) return null
    const { instanceId, sessionId } = test
    const { instance: streamed, instances } = sessionView(s.views, sessionId)
    const seen = instances.find(({ id }) => id === instanceId)?.view?.status
    return runStatus({ instanceId, seen, sessionRuns: running, streamed })
  })
}

/**
 * One test run, followed in the editor it belongs to: the session's own
 * stream (`useTestSession`, which the editor keeps) says how it goes, the Test
 * panel shows it, and the nodes wear it until it ends.
 */
export function useFollowedTest({
  workflowId,
  sessionId,
  instanceId,
}: {
  workflowId: string
  sessionId: string
  instanceId: string
}): FollowedTest {
  const api = useApi()
  const { data: session = null } = useQuery({
    queryKey: testSessionKey(workflowId),
    queryFn: () => api.getTestSession(workflowId).then((r) => r.session),
    retry: false,
  })
  const running = session?.id === sessionId && session.status === 'running'
  const selectInstance = useTestSessionStore((s) => s.selectInstance)
  // The stream reads one run at a time: this one, from when it is shown.
  useEffect(() => {
    if (running) selectInstance(sessionId, instanceId)
  }, [running, sessionId, instanceId, selectInstance])

  const instance = useTestSessionStore((s) =>
    sessionView(s.views, sessionId).instances.find((known) => known.id === instanceId),
  )
  const view = instance?.view
  const streamed = useTestSessionStore((s) => sessionView(s.views, sessionId).instance)
  const status = runStatus({ instanceId, seen: view?.status, sessionRuns: running, streamed })
  const goesOn = status !== null && !isFinalInstanceStatus(status)

  const irNodes = useIrNodes()
  const edges = useWorkflowStore((s) => s.edges)
  const statuses = useMemo(() => {
    // Ended, or cut short: the canvas is the person's again.
    if (!goesOn || !view?.steps) return null
    const graph = {
      nodes: irNodes,
      edges: edges.map((e): IREdge => ({
        id: e.id,
        source: e.source,
        target: e.target,
        ...(typeof e.label === 'string' && { label: e.label }),
      })),
    }
    return mapRunStepsToNodeStatuses(
      irNodes.map((n) => n.id),
      view.steps.map(runStepOf),
      view.status ?? 'running',
      graphShapeOf(graph),
    )
  }, [goesOn, view, irNodes, edges])

  const lastRunShown = useCanvasLayoutStore((s) => s.openTool === 'last-run')
  const setOverlay = useRunOverlayStore((s) => s.setOverlay)
  const clearOverlay = useRunOverlayStore((s) => s.clearOverlay)
  useEffect(() => {
    if (!statuses || lastRunShown) return
    setOverlay(statuses)
    return clearOverlay
  }, [statuses, lastRunShown, setOverlay, clearOverlay])

  const waits = (going: string) =>
    irNodes.find(
      (node) =>
        node.type === 'wait_for_event' &&
        Object.hasOwn(statuses ?? {}, node.id) &&
        statuses![node.id] === going,
    )
  const waiting = waits('paused') ?? waits('running')
  const eventType = waiting && (waiting.data as { eventType?: unknown }).eventType
  const waitsFor = typeof eventType === 'string' && eventType ? eventType : null

  return { status, waitsFor }
}
