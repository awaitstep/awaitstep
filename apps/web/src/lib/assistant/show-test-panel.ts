import { useCanvasLayoutStore } from '../../stores/canvas-layout-store'
import { useIdeLayoutStore } from '../../stores/ide-layout-store'
import { useWorkflowStore } from '../../stores/workflow-store'

/** Opens the Test panel of the view on screen, where Steppy's test is followed. */
export function showTestPanel(onCanvas: boolean) {
  if (!onCanvas) {
    useIdeLayoutStore.getState().showDock('session')
    return
  }
  // One panel under the canvas at a time: a check's result makes way.
  useWorkflowStore.setState({ simulationResult: null })
  useCanvasLayoutStore.getState().setTestRunOpen(true)
}
