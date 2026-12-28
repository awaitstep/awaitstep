import { useEffect, useMemo } from 'react'
import { useQuery } from '@tanstack/react-query'
import type { Edge as IREdge } from '@awaitstep/ir'
import { useApi } from '../contexts/api-client-context'
import { runStepOf } from '../lib/ide/test-instance'
import { graphShapeOf, mapRunStepsToNodeStatuses } from '../lib/run-steps'
import { useCanvasLayoutStore } from '../stores/canvas-layout-store'
import { useRunOverlayStore } from '../stores/run-overlay-store'
import { sessionView, useTestSessionStore } from '../stores/test-session-store'
import { useWorkflowStore } from '../stores/workflow-store'
import { useIrNodes } from './use-ir-nodes'
import { useTestInstance } from './use-test-instance'
import { testSessionKey } from './use-test-session'

interface FollowedTest {
  /** Null while its session is not the one open: nothing more is known of it here. */
  status: string | null
  /** The event it waits for. */
  waitsFor: string | null
  sendEvent: () => Promise<boolean>
  sending: boolean
}

/** Of a followed test, only how it stands: as `useFollowedTest`, which reads it, has it. */
export function useTestStatus(
  test: { workflowId: string; sessionId: string; instanceId: string } | null,
): string | null {
  const { data: session } = useQuery<{ id: string; status: string } | null>({
    queryKey: testSessionKey(test?.workflowId ?? ''),
    enabled: false,
  })
  const known = useTestSessionStore((s) =>
    test
      ? sessionView(s.views, test.sessionId).instances.find(({ id }) => id === test.instanceId)
      : undefined,
  )
  const running = test !== null && session?.id === test.sessionId && session.status === 'running'
  return known?.view?.status ?? (running ? 'running' : null)
}

/**
 * One test run, followed on the canvas it belongs to: the session's own
 * stream (`useTestSession`, which the canvas keeps) says how it goes, and the
 * nodes wear it.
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
  const ours = session?.id === sessionId ? session : null
  const running = ours?.status === 'running'
  const selectInstance = useTestSessionStore((s) => s.selectInstance)
  // The stream reads one run at a time: this one, from when it is shown.
  useEffect(() => {
    if (running) selectInstance(sessionId, instanceId)
  }, [running, sessionId, instanceId, selectInstance])

  const instance = useTestSessionStore((s) =>
    sessionView(s.views, sessionId).instances.find((known) => known.id === instanceId),
  )
  const view = instance?.view
  const status = view?.status ?? (running ? 'running' : null)

  const irNodes = useIrNodes()
  const edges = useWorkflowStore((s) => s.edges)
  const statuses = useMemo(() => {
    if (!view?.steps) return null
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
  }, [view, irNodes, edges])

  const lastRunShown = useCanvasLayoutStore((s) => s.openTool === 'last-run')
  const setOverlay = useRunOverlayStore((s) => s.setOverlay)
  const clearOverlay = useRunOverlayStore((s) => s.clearOverlay)
  useEffect(() => {
    if (!statuses || lastRunShown) return
    setOverlay(statuses)
    return clearOverlay
  }, [statuses, lastRunShown, setOverlay, clearOverlay])

  const state = useTestInstance(ours)
  const waits = (going: string) =>
    irNodes.find(
      (node) =>
        node.type === 'wait_for_event' &&
        Object.hasOwn(statuses ?? {}, node.id) &&
        statuses![node.id] === going,
    )
  const waiting = waits('paused') ?? waits('running')
  const eventType = waiting && (waiting.data as { eventType?: unknown }).eventType
  const waitsFor = running && typeof eventType === 'string' && eventType ? eventType : null

  return {
    status,
    waitsFor,
    sendEvent: () => (waitsFor ? state.sendEvent(waitsFor, {}) : Promise.resolve(false)),
    sending: state.sending,
  }
}
