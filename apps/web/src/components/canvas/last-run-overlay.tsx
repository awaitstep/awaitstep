import { useEffect, useMemo } from 'react'
import { History } from 'lucide-react'
import type { Edge as IREdge } from '@awaitstep/ir'
import { useLastRunSteps } from '../../hooks/use-last-run-steps'
import { graphShapeOf, mapRunStepsToNodeStatuses } from '../../lib/run-steps'
import { timeAgo } from '../../lib/time'
import { useCanvasLayoutStore } from '../../stores/canvas-layout-store'
import { useRunOverlayStore } from '../../stores/run-overlay-store'
import { useWorkflowStore } from '../../stores/workflow-store'
import { useIrNodes } from '../../hooks/use-ir-nodes'
import { ControlButton } from './canvas-control-button'

/**
 * "Last run" on the editor canvas: while on, the canvas wears the latest
 * run's step statuses — green done, red failed, amber a wait that timed out,
 * blue running — with each branch, parallel, loop and try/catch taking its
 * children's. Its caption sits above the nearest positioned parent, the
 * actions at the canvas's bottom right. Off by default; nothing is fetched until it is turned on.
 */
export function LastRunOverlay({ workflowId }: { workflowId: string }) {
  const on = useCanvasLayoutStore((s) => s.openTool === 'last-run')
  const toggleTool = useCanvasLayoutStore((s) => s.toggleTool)
  const lastRun = useLastRunSteps(workflowId, on)
  const irNodes = useIrNodes()
  const edges = useWorkflowStore((s) => s.edges)
  const setOverlay = useRunOverlayStore((s) => s.setOverlay)
  const clearOverlay = useRunOverlayStore((s) => s.clearOverlay)

  // The run ran a deployed version; nodes added since simply show nothing.
  const statuses = useMemo(() => {
    if (!on || !lastRun.run) return null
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
      graph.nodes.map((n) => n.id),
      lastRun.steps,
      lastRun.run.status,
      graphShapeOf(graph),
    )
  }, [on, lastRun.run, lastRun.steps, irNodes, edges])

  // The overlay store is shared by every canvas: owned while this is on, and released after.
  useEffect(() => {
    if (statuses) setOverlay(statuses)
    else clearOverlay()
  }, [statuses, setOverlay, clearOverlay])
  useEffect(() => () => clearOverlay(), [clearOverlay])

  function handleToggle() {
    toggleTool('last-run')
  }

  let caption: string | null = null
  if (on && lastRun.loading) caption = 'Loading the last run…'
  else if (on && lastRun.failed) caption = 'Couldn’t load the last run'
  else if (on && !lastRun.run) caption = 'No runs yet'
  else if (on && lastRun.run) caption = `${lastRun.run.status} · ${timeAgo(lastRun.run.createdAt)}`

  return (
    <>
      <ControlButton
        id="last-run"
        label="Last run"
        tip={caption ? `Last run: ${caption}` : 'Show the last run'}
        pressed={on}
        onClick={handleToggle}
      >
        <History />
      </ControlButton>
      {caption && (
        <span
          role="status"
          className="absolute bottom-full right-0 mb-2 whitespace-nowrap rounded-md border border-border bg-card/95 px-2.5 py-1.5 text-xs text-muted-foreground shadow-md"
        >
          {caption}
        </span>
      )}
    </>
  )
}
