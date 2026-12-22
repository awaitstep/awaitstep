import { useWorkflowStore } from '../../stores/workflow-store'
import { useCanvasLayoutStore } from '../../stores/canvas-layout-store'
import { isTriggerNodeId } from '../../lib/trigger/trigger-view'
import { focusNodeSettingsButton } from '../../lib/canvas/node-settings-anchor'
import { CanvasTriggerPanel } from '../trigger/canvas-trigger-panel'
import { NodeSettingsBody } from './node-settings/node-settings-body'
import { NodeWriterContext, type NodeWriter } from './node-settings/panel-context'

export type { NodeWriter, PanelEdge } from './node-settings/panel-context'

/**
 * The selected node's settings on the canvas. Close hides them and leaves the
 * node selected; its Settings button brings them back.
 */
export function NodeConfigPanel() {
  const selectedNodeId = useWorkflowStore((s) => s.selectedNodeId)
  if (!selectedNodeId) return null
  if (isTriggerNodeId(selectedNodeId)) return <CanvasTriggerPanel />
  // Keyed by the node, so the open tab and the larger editor start afresh when another is picked.
  return <NodeSettingsBody key={selectedNodeId} nodeId={selectedNodeId} onClose={closeSettings} />
}

// Focus goes back to the node's Settings button, as it does on Esc.
function closeSettings() {
  useCanvasLayoutStore.getState().setInspectorOpen(false)
  const nodeId = useWorkflowStore.getState().selectedNodeId
  if (nodeId) focusNodeSettingsButton(nodeId)
}

/**
 * The same settings as Code opens them from a step's file or details, in the same card:
 * no Delete — Code's Remove reconnects the steps — and a step's code left to
 * its file. Changes go through `writer`, which records them as pending edits.
 */
export function NodeSettingsPanel({
  nodeId,
  readOnly,
  writer,
  onClose,
}: {
  nodeId: string
  readOnly: boolean
  writer: NodeWriter
  onClose: () => void
}) {
  return (
    <NodeWriterContext.Provider value={writer}>
      <NodeSettingsBody
        key={nodeId}
        nodeId={nodeId}
        embedded
        readOnly={readOnly}
        onClose={onClose}
      />
    </NodeWriterContext.Provider>
  )
}
