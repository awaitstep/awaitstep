import type { ReactNode } from 'react'
import { useReactFlow } from '@xyflow/react'
import { Grid2x2, Maximize, Minus, Plus, Redo2, Rows3, Undo2 } from 'lucide-react'
import { isMacPlatform } from '../../lib/platform'
import { useCanvasLayoutStore, type CanvasDensity } from '../../stores/canvas-layout-store'
import { useTemporalStore } from '../../stores/workflow-store'
import { TooltipProvider } from '../ui/tooltip'
import { ControlButton, ControlGroup } from './canvas-control-button'
import { redoWithFeedback, undoWithFeedback } from './time-travel'

interface CanvasViewControlsProps {
  readOnly: boolean
  onFit: () => void
}

const ZOOM_MS = 150

/** How the canvas is looked at, at its bottom left: zoom and fit, undo and redo, and how steps are drawn. */
export function CanvasViewControls({ readOnly, onFit }: CanvasViewControlsProps) {
  const { zoomIn, zoomOut } = useReactFlow()
  const canUndo = useTemporalStore((t) => t.pastStates.length > 0)
  const canRedo = useTemporalStore((t) => t.futureStates.length > 0)
  const density = useCanvasLayoutStore((s) => s.density)
  const setDensity = useCanvasLayoutStore((s) => s.setDensity)
  const isMac = isMacPlatform()

  function handleZoomIn() {
    void zoomIn({ duration: ZOOM_MS })
  }

  function handleZoomOut() {
    void zoomOut({ duration: ZOOM_MS })
  }

  function densityButton(value: CanvasDensity, label: string, icon: ReactNode) {
    return (
      <ControlButton label={label} pressed={density === value} onClick={() => setDensity(value)}>
        {icon}
      </ControlButton>
    )
  }

  return (
    <TooltipProvider delayDuration={300}>
      <div role="toolbar" aria-label="Canvas view" className="flex flex-wrap items-center gap-2">
        <ControlGroup>
          <ControlButton label="Zoom out" onClick={handleZoomOut}>
            <Minus />
          </ControlButton>
          <ControlButton label="Zoom in" onClick={handleZoomIn}>
            <Plus />
          </ControlButton>
          <ControlButton label="Fit to screen (F)" onClick={onFit}>
            <Maximize />
          </ControlButton>
        </ControlGroup>
        {!readOnly && (
          <ControlGroup>
            <ControlButton
              label={canUndo ? `Undo (${isMac ? '⌘Z' : 'Ctrl+Z'})` : 'Nothing to undo'}
              off={!canUndo}
              onClick={undoWithFeedback}
            >
              <Undo2 />
            </ControlButton>
            <ControlButton
              label={canRedo ? `Redo (${isMac ? '⇧⌘Z' : 'Ctrl+Shift+Z'})` : 'Nothing to redo'}
              off={!canRedo}
              onClick={redoWithFeedback}
            >
              <Redo2 />
            </ControlButton>
          </ControlGroup>
        )}
        <ControlGroup>
          {densityButton('detailed', 'Detailed steps', <Rows3 />)}
          {densityButton('compact', 'Compact steps', <Grid2x2 />)}
        </ControlGroup>
      </div>
    </TooltipProvider>
  )
}
