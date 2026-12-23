import { coversSettings, useCanvasLayoutStore } from '../stores/canvas-layout-store'
import { useWorkflowStore } from '../stores/workflow-store'

/**
 * The canvas inspector's toggle. Visible means on screen, not merely allowed:
 * with no step selected nothing is showing, and a wide card (the code, the variables) takes the space.
 */
export function useInspectorToggle(): { visible: boolean; toggle: () => void } {
  const inspectorOpen = useCanvasLayoutStore((s) => s.inspectorOpen)
  const covered = useCanvasLayoutStore(coversSettings)
  const selectedNodeId = useWorkflowStore((s) => s.selectedNodeId)
  const visible = inspectorOpen && !!selectedNodeId && !covered

  // Asking for the inspector opens it; asking again hides it. With nothing
  // selected there is nothing to show.
  // While a wide card is up, the inspector is behind it: this closes the
  // card and brings the selected step's settings back into view.
  function toggle() {
    if (!selectedNodeId) return
    const layout = useCanvasLayoutStore.getState()
    if (covered) {
      layout.closeToolPanels()
      layout.setInspectorOpen(true)
      return
    }
    layout.setInspectorOpen(!visible)
  }

  return { visible, toggle }
}
