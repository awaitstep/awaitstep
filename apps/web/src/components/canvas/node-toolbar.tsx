import type { MouseEvent } from 'react'
import { Copy, Ellipsis, Settings, Trash2 } from 'lucide-react'
import { NODE_PART_ATTRIBUTE, focusNodeSettings } from '../../lib/canvas/node-settings-anchor'
import { cn } from '../../lib/utils'
import { coversSettings, useCanvasLayoutStore } from '../../stores/canvas-layout-store'
import { useWorkflowStore } from '../../stores/workflow-store'
import { Button } from '../ui/button'
import { MENU_BUTTON_ATTRIBUTE, useCanvasMenuNode } from './canvas-menu-node'
import { canLeaveSelectedNode } from './leave-guard'

interface NodeToolbarProps {
  nodeId: string
  /** Shown without a hover: the step is selected. */
  selected: boolean
  /** Over an icon rather than a card: icons only. */
  compact?: boolean
}

/** A step's own actions, in a bar just above it, while it is hovered or selected. */
export function NodeToolbar({ nodeId, selected, compact = false }: NodeToolbarProps) {
  const duplicateNodes = useWorkflowStore((s) => s.duplicateNodes)
  const removeNode = useWorkflowStore((s) => s.removeNode)
  const selectNode = useWorkflowStore((s) => s.selectNode)
  // The step whose settings show, not `selected`: a right-click marks a step without opening them.
  const current = useWorkflowStore((s) => s.selectedNodeId === nodeId)
  const settingsOpen = useCanvasLayoutStore((s) => current && s.inspectorOpen && !coversSettings(s))
  const menu = useCanvasMenuNode()
  const menuOpen = menu.nodeId === nodeId

  function handleSettings(event: MouseEvent) {
    event.stopPropagation()
    const layout = useCanvasLayoutStore.getState()
    if (settingsOpen) {
      layout.setInspectorOpen(false)
      return
    }
    if (!current) {
      if (!canLeaveSelectedNode(nodeId)) return
      selectNode(nodeId)
    }
    layout.closeToolPanels()
    layout.setInspectorOpen(true)
    focusNodeSettings()
  }

  function handleDuplicate(event: MouseEvent) {
    event.stopPropagation()
    duplicateNodes([nodeId])
  }

  function handleDelete(event: MouseEvent) {
    event.stopPropagation()
    removeNode(nodeId)
  }

  // The canvas owns the step's menu: the button opens the one a right-click does.
  function handleMore(event: MouseEvent<HTMLElement>) {
    event.stopPropagation()
    if (menuOpen) {
      menu.close()
      return
    }
    const bar = event.currentTarget.parentElement ?? event.currentTarget
    const box = bar.getBoundingClientRect()
    event.currentTarget.dispatchEvent(
      new window.MouseEvent('contextmenu', {
        bubbles: true,
        cancelable: true,
        clientX: box.right + 8,
        clientY: box.top,
      }),
    )
  }

  return (
    // The padding under the bar keeps the hover alive on the way up from the step.
    <div
      className={cn(
        'nodrag nopan absolute bottom-full left-1/2 z-10 -translate-x-1/2 transition-opacity duration-100',
        compact ? 'w-max pb-4' : 'w-[220px] pb-3',
        selected || menuOpen
          ? 'opacity-100'
          : 'pointer-events-none opacity-0 focus-within:pointer-events-auto focus-within:opacity-100 group-hover:pointer-events-auto group-hover:opacity-100',
      )}
    >
      <div
        role="toolbar"
        {...{ [NODE_PART_ATTRIBUTE]: 'actions' }}
        aria-label="Step actions"
        className="flex items-center justify-between rounded-[9px] border border-border bg-card p-[3px] shadow-lg"
      >
        <Button
          type="button"
          variant="ghost"
          aria-label="Settings"
          title={compact ? 'Settings' : undefined}
          aria-expanded={settingsOpen}
          data-node-settings-button=""
          onClick={handleSettings}
          className={cn(
            'h-7 gap-[7px] rounded-md px-[9px] text-[13px] font-medium hover:bg-muted [&_svg]:size-3.5',
            compact && 'w-8 px-0',
            settingsOpen && 'bg-muted',
          )}
        >
          <Settings aria-hidden="true" />
          {!compact && 'Settings'}
        </Button>
        <ToolbarButton label="Duplicate" onClick={handleDuplicate}>
          <Copy aria-hidden="true" />
        </ToolbarButton>
        <ToolbarButton label="Delete" onClick={handleDelete}>
          <Trash2 aria-hidden="true" />
        </ToolbarButton>
        <ToolbarButton label="More" menuOpen={menuOpen} onClick={handleMore}>
          <Ellipsis aria-hidden="true" />
        </ToolbarButton>
      </div>
    </div>
  )
}

interface ToolbarButtonProps {
  label: string
  /** Set on the button that opens the step's menu: whether it is open. */
  menuOpen?: boolean
  onClick: (event: MouseEvent<HTMLElement>) => void
  children: React.ReactNode
}

function ToolbarButton({ label, menuOpen, onClick, children }: ToolbarButtonProps) {
  return (
    <Button
      type="button"
      variant="ghost"
      size="icon"
      aria-label={label}
      aria-expanded={menuOpen}
      aria-haspopup={menuOpen === undefined ? undefined : 'menu'}
      {...(menuOpen !== undefined && { [MENU_BUTTON_ATTRIBUTE]: '' })}
      title={label}
      onClick={onClick}
      className={cn(
        'h-7 w-8 rounded-md text-muted-foreground hover:bg-muted hover:text-foreground [&_svg]:size-3.5',
        menuOpen && 'bg-muted text-foreground',
      )}
    >
      {children}
    </Button>
  )
}
