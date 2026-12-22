import { NodeSettingsPanel, type NodeWriter } from '../canvas/node-config-panel'
import { useCodeNodeWriter } from './code-node-writer'
import { useNodeEdit } from './node-edit-context'
import { SettingsCard } from './settings-card'

interface StepSettingsCardProps {
  nodeId: string
  nodeName: string
  anchor: HTMLElement
  align: 'start' | 'end'
  onClose: () => void
}

/** A step's settings, under the button that opened them and written as Code writes them: each change waits for Save. */
export function StepSettingsCard({ nodeId, nodeName, onClose, ...place }: StepSettingsCardProps) {
  const edit = useNodeEdit()
  const writer = useCodeNodeWriter()
  const readOnly = !edit?.canEdit || writer === null
  return (
    <SettingsCard
      {...place}
      side="bottom"
      title={`${nodeName} settings`}
      readOnly={readOnly}
      onClose={onClose}
    >
      <NodeSettingsPanel
        nodeId={nodeId}
        readOnly={readOnly}
        writer={writer ?? READ_ONLY_WRITER}
        onClose={onClose}
      />
    </SettingsCard>
  )
}

/** Outside the workspace (a preview) nothing is written: the panel is read-only. */
const READ_ONLY_WRITER: NodeWriter = {
  setField: () => {},
  rename: () => {},
  setOutgoing: () => {},
}
