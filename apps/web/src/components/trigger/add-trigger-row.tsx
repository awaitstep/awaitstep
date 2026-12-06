import { DEFAULT_TRIGGER } from '@awaitstep/ir'
import { useShallow } from 'zustand/react/shallow'
import { Button } from '../ui/button'
import { TRIGGER_VISUALS } from '../../lib/node-icon-map'
import { TRIGGER_NODE_ID } from '../../lib/trigger/trigger-view'
import { useWorkflowStore } from '../../stores/workflow-store'

/** Brings the Trigger node back once it was removed; a workflow has at most one. */
export function AddTriggerRow() {
  const { shown, setTrigger, selectNode } = useWorkflowStore(
    useShallow((s) => ({
      shown: s.trigger === null && !s.readOnly,
      setTrigger: s.setTrigger,
      selectNode: s.selectNode,
    })),
  )
  if (!shown) return null

  function handleAdd() {
    setTrigger(DEFAULT_TRIGGER)
    selectNode(TRIGGER_NODE_ID)
  }

  return (
    <div className="border-b border-border px-1.5 py-1.5">
      <Button
        type="button"
        variant="ghost"
        size="sm"
        className="w-full justify-start gap-2 text-xs"
        onClick={handleAdd}
      >
        <span
          className={`flex h-5 w-5 items-center justify-center rounded ${TRIGGER_VISUALS.accent}`}
        >
          {TRIGGER_VISUALS.icon}
        </span>
        Add trigger
        <span className="ml-auto text-muted-foreground">HTTP and schedules</span>
      </Button>
    </div>
  )
}
