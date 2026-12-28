import { useState } from 'react'
import { LocateFixed } from 'lucide-react'
import type { ItemNodes } from '@awaitstep/ir'
import { isTerminalRunStatus } from '../../lib/run-steps'
import type { RunSteps, StepFilter } from '../../hooks/use-run-steps'
import type { StepStatus } from '../../stores/run-overlay-store'
import {
  SegmentedTab,
  SegmentedTabList,
  SegmentedTabPanel,
  SegmentedTabs,
} from '../ui/segmented-tabs'
import { Button } from '../ui/button'
import { Select } from '../ui/select'
import { RunSection } from './parts/run-section'
import { RunCanvasPreview } from './run-canvas-preview'
import { RunTimeline, type RunTimelineProps } from './run-timeline'

interface RunStepsSectionProps extends RunTimelineProps {
  graph: RunGraph
  open: boolean
  onToggle: () => void
}

interface RunGraph {
  ir: string | null
  /** What the graph's marketplace and Library nodes are, read with the page. */
  nodes: ItemNodes | undefined
  nodeStatuses: Record<string, StepStatus> | undefined
}

// As a filter draws its pills.
const TAB =
  'h-[30px] shrink-0 rounded-lg px-3 data-[state=active]:bg-accent data-[state=active]:shadow-none'

/** The run's steps, at the page's full width: on a timeline, or on the graph as the run took it. */
export function RunStepsSection({ graph, open, onToggle, ...timeline }: RunStepsSectionProps) {
  const { workflowId, runStatus, steps, loaded } = timeline
  const [tab, setTab] = useState('timeline')

  return (
    <SegmentedTabs value={tab} onValueChange={setTab}>
      <RunSection
        title="Steps"
        meta={loaded ? steps.meta : undefined}
        actions={
          <>
            {tab === 'timeline' && steps.long && (
              <TimelineControls steps={steps} live={!isTerminalRunStatus(runStatus)} />
            )}
            <SegmentedTabList aria-label="Steps as" className="gap-1 rounded bg-card p-1">
              <SegmentedTab value="timeline" className={TAB}>
                Timeline
              </SegmentedTab>
              <SegmentedTab value="canvas" className={TAB}>
                Canvas
              </SegmentedTab>
            </SegmentedTabList>
          </>
        }
        open={open}
        onToggle={onToggle}
      >
        <SegmentedTabPanel value="timeline">
          <RunTimeline {...timeline} />
        </SegmentedTabPanel>
        <SegmentedTabPanel value="canvas">
          <RunCanvas workflowId={workflowId} graph={graph} />
        </SegmentedTabPanel>
      </RunSection>
    </SegmentedTabs>
  )
}

function TimelineControls({ steps, live }: { steps: RunSteps; live: boolean }) {
  function handleFilter(value: string) {
    steps.setFilter(value as StepFilter)
  }

  return (
    <>
      {live && steps.current && (
        <Button variant="ghost" size="sm" className="relative" onClick={steps.showCurrent}>
          <LocateFixed aria-hidden="true" className="sm:hidden" />
          <span className="max-sm:sr-only">Jump to current</span>
        </Button>
      )}
      <Select
        aria-label="Show steps"
        className="shrink-0 rounded bg-card text-xs font-medium"
        value={steps.filter}
        onValueChange={handleFilter}
        options={[
          { value: 'all', label: 'All steps' },
          { value: 'failed', label: `Failed (${steps.failedCount})` },
        ]}
      />
    </>
  )
}

/** The graph as this run took it: the real canvas, coloured by its steps. */
function RunCanvas({ workflowId, graph }: { workflowId: string; graph: RunGraph }) {
  if (!graph.ir) {
    return (
      <p className="px-3 py-4 sm:px-4 sm:py-6 text-sm text-muted-foreground">
        The version this run used was deleted, so there’s no graph to show.
      </p>
    )
  }
  return (
    <div className="h-[320px] sm:h-[460px]">
      <RunCanvasPreview
        workflowId={workflowId}
        ir={graph.ir}
        nodes={graph.nodes}
        nodeStatuses={graph.nodeStatuses}
      />
    </div>
  )
}
