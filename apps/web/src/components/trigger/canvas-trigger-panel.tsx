import type { WorkflowTrigger } from '@awaitstep/ir'
import { useShallow } from 'zustand/react/shallow'
import { useWorkflowStore } from '../../stores/workflow-store'
import { TriggerPanel } from './trigger-panel'

/** The Trigger node's panel on the canvas, editing the canvas's own store. */
export function CanvasTriggerPanel() {
  const { trigger, kind, readOnly, setTrigger, selectNode } = useWorkflowStore(
    useShallow((s) => ({
      trigger: s.trigger,
      kind: s.kind,
      readOnly: s.readOnly,
      setTrigger: s.setTrigger,
      selectNode: s.selectNode,
    })),
  )
  if (!trigger) return null

  function handleChange(next: WorkflowTrigger) {
    setTrigger(next)
  }

  function handleRemove() {
    setTrigger(null)
    selectNode(null)
  }

  function handleClose() {
    selectNode(null)
  }

  return (
    <TriggerPanel
      trigger={trigger}
      kind={kind}
      readOnly={readOnly}
      onChange={handleChange}
      onRemove={handleRemove}
      onClose={handleClose}
    />
  )
}
