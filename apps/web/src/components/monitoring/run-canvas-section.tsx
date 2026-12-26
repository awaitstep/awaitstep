import type { ItemNodes } from '@awaitstep/ir'
import type { StepStatus } from '../../stores/run-overlay-store'
import { RunSection } from './parts/run-section'
import { RunCanvasPreview } from './run-canvas-preview'

interface RunCanvasSectionProps {
  workflowId: string
  ir: string | null
  /** What the graph's marketplace and Library nodes are, read with the page. */
  nodes: ItemNodes | undefined
  nodeStatuses: Record<string, StepStatus> | undefined
  selectedId: string | undefined
  onPickNode: (nodeId: string) => void
  open: boolean
  onToggle: () => void
}

/** The graph as this run took it: the real canvas, coloured by its steps. */
export function RunCanvasSection({
  workflowId,
  ir,
  nodes,
  nodeStatuses,
  selectedId,
  onPickNode,
  open,
  onToggle,
}: RunCanvasSectionProps) {
  return (
    <RunSection title="Canvas" open={open} onToggle={onToggle}>
      {ir ? (
        <div className="h-[320px] sm:h-[460px]">
          <RunCanvasPreview
            workflowId={workflowId}
            ir={ir}
            nodes={nodes}
            nodeStatuses={nodeStatuses}
            selectedId={selectedId}
            onPickNode={onPickNode}
          />
        </div>
      ) : (
        <p className="px-3 py-4 sm:px-4 sm:py-6 text-sm text-muted-foreground">
          The version this run used was deleted, so there’s no graph to show.
        </p>
      )}
    </RunSection>
  )
}
