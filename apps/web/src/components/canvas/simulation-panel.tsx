import { useCallback, useState } from 'react'
import { ChevronDown, ChevronRight } from 'lucide-react'
import { useReactFlow } from '@xyflow/react'
import { useNodeRegistry } from '../../contexts/node-registry-context'
import type { SimulationPath, SimulationStep } from '../../lib/simulate-workflow'
import { cn } from '../../lib/utils'
import { useWorkflowStore } from '../../stores/workflow-store'
import { Button } from '../ui/button'
import { BESIDE_CHECK_CARD, CheckCard, CheckIssueRow } from './check-card'

/** Marks a step on the canvas and moves to it, without opening its settings. */
function useHighlightNode() {
  const { fitView } = useReactFlow()

  return useCallback(
    (nodeId: string) => {
      // Set in the store directly: React Flow's setNodes would count as an edit.
      const store = useWorkflowStore.getState()
      const updated = store.nodes.map((n) => {
        const shouldSelect = n.id === nodeId
        return n.selected === shouldSelect ? n : { ...n, selected: shouldSelect }
      })
      useWorkflowStore.setState({ nodes: updated })

      void fitView({ nodes: [{ id: nodeId }], duration: 200, ...BESIDE_CHECK_CARD })
    },
    [fitView],
  )
}

function countOf(count: number, noun: string): string {
  return `${count} ${noun}${count === 1 ? '' : 's'}`
}

const NODE_TYPE_LABELS: Record<string, string> = {
  step: 'Step',
  sleep: 'Sleep',
  sleep_until: 'Sleep Until',
  branch: 'Branch',
  parallel: 'Parallel',
  loop: 'Loop',
  try_catch: 'Try / Catch',
  break: 'Exit',
  sub_workflow: 'Call Workflow',
  sub_script: 'Call Function',
  http_request: 'HTTP',
  wait_for_event: 'Event',
}

const STATUS_COLORS: Record<SimulationStep['status'], string> = {
  executed: 'text-status-success',
  'skipped-instant': 'text-status-warning',
  'event-received': 'text-status-info',
  'timed-out': 'text-status-warning',
}

function StepRow({
  step,
  onHighlight,
}: {
  step: SimulationStep
  onHighlight: (id: string) => void
}) {
  const { registry } = useNodeRegistry()
  const typeLabel = Object.hasOwn(NODE_TYPE_LABELS, step.nodeType)
    ? NODE_TYPE_LABELS[step.nodeType]
    : (registry.get(step.nodeType)?.name ?? step.nodeType)

  function handleClick() {
    onHighlight(step.nodeId)
  }

  return (
    <Button
      type="button"
      variant="ghost"
      onClick={handleClick}
      title={step.detail}
      className="h-auto w-full justify-start gap-2 py-1 pl-5 pr-2 text-left text-xs font-normal text-foreground hover:bg-muted"
    >
      <span className="w-5 shrink-0 text-right tabular-nums text-muted-foreground">
        {step.index + 1}
      </span>
      <span className="max-w-[40%] shrink-0 truncate text-foreground">{step.nodeName}</span>
      <span className="shrink-0 rounded bg-muted px-1 py-0.5 text-2xs text-muted-foreground">
        {typeLabel}
      </span>
      <span className={cn('min-w-0 truncate', STATUS_COLORS[step.status])}>{step.detail}</span>
    </Button>
  )
}

function PathSection({
  path,
  only,
  onHighlight,
}: {
  path: SimulationPath
  /** The one path there is: open from the start. */
  only: boolean
  onHighlight: (id: string) => void
}) {
  const [expanded, setExpanded] = useState(only)
  const Chevron = expanded ? ChevronDown : ChevronRight

  function handleToggle() {
    setExpanded((open) => !open)
  }

  return (
    <div className="border-b border-border/60 py-0.5 last:border-b-0">
      <Button
        type="button"
        variant="ghost"
        onClick={handleToggle}
        aria-expanded={expanded}
        title={path.label}
        className="h-auto w-full justify-start gap-2 px-2 py-1.5 text-left text-xs font-normal text-foreground hover:bg-muted [&_svg]:size-3"
      >
        <Chevron aria-hidden="true" className="text-muted-foreground" />
        <span className="min-w-0 flex-1 truncate">{path.label}</span>
        <span
          className={cn(
            'shrink-0 rounded px-1.5 py-0.5 text-2xs font-medium',
            path.completed
              ? 'bg-status-success/10 text-status-success'
              : 'bg-status-error/10 text-status-error',
          )}
        >
          {path.completed ? 'complete' : 'incomplete'}
        </span>
      </Button>
      {expanded &&
        path.steps.map((step) => (
          <StepRow key={step.index} step={step} onHighlight={onHighlight} />
        ))}
    </div>
  )
}

/** What Check found: the problems first, then every path a run can take. */
export function SimulationPanel() {
  const simulationResult = useWorkflowStore((s) => s.simulationResult)
  const clearSimulation = useWorkflowStore((s) => s.clearSimulation)
  const highlightNode = useHighlightNode()

  if (!simulationResult) return null

  const { paths, issues } = simulationResult
  const found = issues.length > 0 ? countOf(issues.length, 'problem') : 'No problems'

  return (
    <CheckCard
      title="Check"
      summary={
        <>
          <span
            className={cn(
              'font-medium',
              issues.length > 0 ? 'text-status-error' : 'text-status-success',
            )}
          >
            {found}
          </span>
          {paths.length > 0 && ` · ${countOf(paths.length, 'path')}`}
        </>
      }
      onClose={clearSimulation}
    >
      {issues.map((issue, index) => (
        <CheckIssueRow
          key={index}
          severity="error"
          nodeName={issue.nodeName}
          message={issue.message}
          onOpen={issue.nodeId ? () => highlightNode(issue.nodeId) : undefined}
        />
      ))}
      {paths.map((path) => (
        <PathSection
          key={`${path.id}-${path.label}`}
          path={path}
          only={paths.length === 1}
          onHighlight={highlightNode}
        />
      ))}
    </CheckCard>
  )
}
