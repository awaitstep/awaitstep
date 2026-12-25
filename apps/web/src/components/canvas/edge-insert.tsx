import { useState, type KeyboardEvent, type SyntheticEvent } from 'react'
import { useStore } from '@xyflow/react'
import { Plus } from 'lucide-react'
import type { NodeType } from '@awaitstep/ir'
import { cn } from '../../lib/utils'
import { nodeNameIn } from '../../lib/canvas/node-name'
import { isTriggerNodeId } from '../../lib/trigger/trigger-view'
import { useNodeRegistry } from '../../contexts/node-registry-context'
import { useWorkflowStore } from '../../stores/workflow-store'
import { Button } from '../ui/button'
import { Popover, PopoverContent, PopoverTrigger } from '../ui/popover'
import { canLeaveSelectedNode } from './leave-guard'
import { NodeInsertList } from './node-insert-list'

interface EdgeInsertProps {
  edgeId: string
  source: string
  target: string
  x: number
  y: number
}

/** The list is portalled, but its events still bubble through React to the canvas. */
function stopAtList(event: SyntheticEvent) {
  event.stopPropagation()
}

/** Enter and Space on the + would select its line too; other keys are still the page's. */
function stopLineKeys(event: KeyboardEvent) {
  if (event.key === 'Enter' || event.key === ' ') event.stopPropagation()
}

/** The + on a line: picks a step to put between its two ends. */
export function EdgeInsert({ edgeId, source, target, x, y }: EdgeInsertProps) {
  const [open, setOpen] = useState(false)
  const insertNodeOnEdge = useWorkflowStore((s) => s.insertNodeOnEdge)
  const addNodeFromSide = useWorkflowStore((s) => s.addNodeFromSide)
  const { registry } = useNodeRegistry()
  const sourceName = useWorkflowStore((s) => nodeNameIn(s.nodes, source) ?? 'Trigger')

  function handleOpenChange(next: boolean) {
    // Adding selects the new step, so it leaves the selected one like a click would.
    if (next && !canLeaveSelectedNode(null)) return
    setOpen(next)
  }

  function handlePick(type: NodeType) {
    setOpen(false)
    // The trigger's line is drawn, not stored: a step on it is one before the first.
    if (isTriggerNodeId(source)) addNodeFromSide(target, 'top', type, registry)
    else insertNodeOnEdge(type, null, edgeId, registry)
  }

  return (
    <Popover open={open} onOpenChange={handleOpenChange}>
      <PopoverTrigger asChild>
        <Button
          type="button"
          variant="ghost"
          size="icon"
          aria-label={`Add a node after ${sourceName}`}
          title="Add a node here"
          onClick={stopAtList}
          onDoubleClick={stopAtList}
          onKeyDown={stopLineKeys}
          style={{ transform: `translate(-50%, -50%) translate(${x}px, ${y}px)` }}
          className={cn(
            'nodrag nopan pointer-events-auto absolute size-5 rounded-full border border-border bg-card text-foreground/80 hover:border-primary hover:bg-primary hover:text-primary-foreground [&_svg]:size-3',
            open && 'border-primary bg-primary text-primary-foreground ring-4 ring-primary/20',
          )}
        >
          <Plus strokeWidth={2.4} aria-hidden="true" />
        </Button>
      </PopoverTrigger>
      <PopoverContent
        side="right"
        align="start"
        sideOffset={14}
        className="nodrag nowheel nokey w-[300px] max-h-[min(480px,var(--radix-popover-content-available-height))]"
      >
        <div
          className="flex min-h-0 flex-1 flex-col"
          onClick={stopAtList}
          onDoubleClick={stopAtList}
          onContextMenu={stopAtList}
          onKeyDown={stopAtList}
          onPointerDown={stopAtList}
          onMouseDown={stopAtList}
        >
          <NodeInsertList title={`Add a node after ${sourceName}`} onPick={handlePick} />
        </div>
      </PopoverContent>
    </Popover>
  )
}

/** Whether lines on this canvas take a new step: never in a preview or a read-only view. */
export function useEdgeInsertable(): boolean {
  return useStore((s) => s.nodesConnectable)
}
