import { useEffect, useMemo, useRef } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import type { WorkflowNode, Edge as IREdge } from '@awaitstep/ir'
import type { RunStep } from '../lib/api-client'
import {
  buildRunTimeline,
  graphShapeOf,
  isTerminalRunStatus,
  mapRunStepsToNodeStatuses,
  type RunGraphShape,
} from '../lib/run-steps'
import { buildStepList, type StepListEntry } from '../lib/run-step-list'
import { runPageKey, type HeldRunPage } from '../lib/run-page-cache'
import type { StepStatus } from '../stores/run-overlay-store'

const NO_STEPS: RunStep[] = []
const NO_COALESCED: Record<string, string> = {}

export interface RunTelemetry {
  /** The run's version's graph, as text for the canvas; null when it was deleted. */
  ir: string | null
  steps: RunStep[]
  /** Whether the steps have been read at least once. */
  stepsLoaded: boolean
  /** Why there are no steps, where the provider says. */
  stepsNotice: string | undefined
  /** Per-node status for the canvas; undefined until the steps are in. */
  nodeStatuses: Record<string, StepStatus> | undefined
  entries: StepListEntry[]
  /** The time axis the step bars share. */
  spanMs: number
}

/**
 * A run's graph and steps as its page holds them, worked into what the Path
 * and Steps cards draw. Reads nothing itself: the page's one read and its
 * stream keep them current.
 */
export function useRunTelemetry(workflowId: string, page: HeldRunPage): RunTelemetry {
  const queryClient = useQueryClient()
  const { run, steps: stepsResponse } = page
  const ir = page.graph?.ir ?? null
  const isActive = !isTerminalRunStatus(run.status)

  // The steps held when the run ends may predate the sync that finalized
  // them. One more read closes the gap, unless the stream has sent the last.
  const wasActive = useRef(isActive)
  useEffect(() => {
    if (wasActive.current && !isActive) {
      const queryKey = runPageKey(workflowId, run.id)
      if (!queryClient.getQueryData<HeldRunPage>(queryKey)?.steps?.settled) {
        void queryClient.invalidateQueries({ queryKey, exact: true })
      }
    }
    wasActive.current = isActive
  }, [isActive, queryClient, workflowId, run.id])

  const steps = stepsResponse?.data ?? NO_STEPS
  const coalescedInto = stepsResponse?.coalescedInto ?? NO_COALESCED

  const graph = useMemo(() => {
    if (!ir) return null
    try {
      return JSON.parse(ir) as { nodes: WorkflowNode[]; edges: IREdge[] }
    } catch {
      return null
    }
  }, [ir])
  const shape = useMemo<RunGraphShape | null>(() => (graph ? graphShapeOf(graph) : null), [graph])

  const nodeStatuses = useMemo(() => {
    // Only what the provider reported: no overlay until the steps are in, and a run that
    // reported none (it never started, or its records are gone) colours nothing — a guess
    // from the graph would paint paths that never ran.
    if (!graph || !shape || !stepsResponse) return undefined
    return mapRunStepsToNodeStatuses(
      graph.nodes.map((n) => n.id),
      steps,
      coalescedInto,
      run.status,
      shape,
    )
  }, [graph, shape, stepsResponse, steps, coalescedInto, run.status])

  const endedAt = isActive ? null : run.updatedAt
  const { entries, spanMs } = useMemo(() => {
    const timeline = buildRunTimeline(steps, { status: run.status, endedAt })
    const list = buildStepList({
      rows: timeline.rows,
      steps,
      runStatus: run.status,
      nodeNames: Object.fromEntries((graph?.nodes ?? []).map((n) => [n.id, n.name])),
      containment: shape?.containment ?? new Map(),
      types: shape?.types ?? new Map(),
    })
    return { entries: list, spanMs: timeline.spanMs }
  }, [steps, run.status, endedAt, graph, shape])

  return {
    ir,
    steps,
    stepsLoaded: Boolean(stepsResponse),
    stepsNotice: stepsResponse?.notice,
    nodeStatuses,
    entries,
    spanMs,
  }
}
