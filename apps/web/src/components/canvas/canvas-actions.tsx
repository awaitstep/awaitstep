import { Code2, Download, ListChecks } from 'lucide-react'
import { DECIDE_FIRST } from '../../lib/assistant/lay-proposal'
import { isToolPanelOpen, useCanvasLayoutStore } from '../../stores/canvas-layout-store'
import { useWorkflowStore } from '../../stores/workflow-store'
import { TooltipProvider } from '../ui/tooltip'
import { ControlButton, ControlGroup } from './canvas-control-button'
import { LastRunOverlay } from './last-run-overlay'

interface CanvasActionsProps {
  /** Null until it is saved: there are no runs to show. */
  workflowId: string | null
  /** False where the workflow can't be edited. */
  canCheck: boolean
  onExport: () => void
  /** Steppy's changes show over the workflow: what is on the canvas isn't saved. */
  reviewing?: boolean
  /** No steps: nothing to view, check or export. */
  empty: boolean
}

/** What can be done with the whole workflow, at the canvas's bottom right: see its last run and its code, check it, export it. */
export function CanvasActions({
  workflowId,
  canCheck,
  onExport,
  reviewing = false,
  empty,
}: CanvasActionsProps) {
  const codeOpen = useCanvasLayoutStore((s) => s.openTool === 'code')
  const toggleTool = useCanvasLayoutStore((s) => s.toggleTool)
  const closeToolLists = useCanvasLayoutStore((s) => s.closeToolLists)
  const checked = useWorkflowStore((s) => s.simulationResult !== null)
  const runSimulation = useWorkflowStore((s) => s.runSimulation)
  const clearSimulation = useWorkflowStore((s) => s.clearSimulation)
  // A tool's panel covers the result: pressing Check then brings it forward, checked again.
  const covered = useCanvasLayoutStore(isToolPanelOpen)
  const checkOpen = checked && !covered

  function handleToggleCode() {
    toggleTool('code')
  }

  // The result opens above its button, in place of whatever else was open.
  function handleToggleCheck() {
    if (checkOpen) {
      clearSimulation()
      return
    }
    useCanvasLayoutStore.getState().closeToolPanels()
    useCanvasLayoutStore.getState().setTestRunOpen(false)
    runSimulation()
  }

  function handleExport() {
    closeToolLists()
    onExport()
  }

  return (
    <TooltipProvider delayDuration={300}>
      <div role="toolbar" aria-label="Workflow actions" className="relative">
        <ControlGroup>
          {workflowId && <LastRunOverlay workflowId={workflowId} />}
          <ControlButton
            id="view-code"
            label="View code"
            tip={empty ? 'View code: add a node first' : undefined}
            pressed={codeOpen}
            off={empty}
            onClick={handleToggleCode}
          >
            <Code2 />
          </ControlButton>
          {canCheck && (
            <ControlButton
              label="Check"
              tip={empty ? 'Check: add a node first' : 'Check for problems'}
              pressed={checkOpen}
              // Still closes a result left open by removing the last step.
              off={empty && !checkOpen}
              onClick={handleToggleCheck}
            >
              <ListChecks />
            </ControlButton>
          )}
          <ControlButton
            label="Export"
            tip={empty ? 'Export: add a node first' : reviewing ? DECIDE_FIRST : undefined}
            off={empty || reviewing}
            onClick={handleExport}
          >
            <Download />
          </ControlButton>
        </ControlGroup>
      </div>
    </TooltipProvider>
  )
}
