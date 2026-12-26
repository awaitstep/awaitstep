import {
  useEffect,
  useRef,
  type ComponentType,
  type KeyboardEvent as ReactKeyboardEvent,
} from 'react'
import { createPortal } from 'react-dom'
import { MENU_BUTTON_ATTRIBUTE } from './canvas-menu-node'
import { OPEN_LAYER_ATTRIBUTE } from '../../lib/shortcuts/key-context'
import {
  ClipboardPaste,
  Copy,
  FileCode2,
  Files,
  Maximize,
  Pencil,
  Plus,
  Settings,
  Trash2,
} from 'lucide-react'
import { isMacPlatform } from '../../lib/platform'

export type ContextMenuAction =
  'settings' | 'rename' | 'open-code' | 'duplicate' | 'copy' | 'delete' | 'paste' | 'add' | 'fit'

interface CanvasContextMenuProps {
  x: number
  y: number
  type: 'node' | 'pane'
  /** The canvas can't be changed: only looking and copying are offered. */
  readOnly: boolean
  /** The Trigger node, which has settings and can be removed, but is no step. */
  trigger?: boolean
  /** The step has a code file to open. */
  canOpenCode?: boolean
  onAction: (action: ContextMenuAction) => void
  onClose: () => void
}

const MENU_WIDTH = 236

const mod = isMacPlatform() ? '⌘' : 'Ctrl+'

export function CanvasContextMenu({
  x,
  y,
  type,
  readOnly,
  trigger = false,
  canOpenCode = false,
  onAction,
  onClose,
}: CanvasContextMenuProps) {
  const ref = useRef<HTMLDivElement>(null)
  const openedFrom = useRef<HTMLElement | null>(null)

  // The keyboard moves in, and goes back where it was when the menu is done.
  useEffect(() => {
    const from = document.activeElement
    // Run twice in development: the second time the menu itself has the focus.
    if (from instanceof HTMLElement && !ref.current?.contains(from)) openedFrom.current = from
    menuItems(ref.current)[0]?.focus({ preventScroll: true })
  }, [])

  function returnFocus() {
    openedFrom.current?.focus({ preventScroll: true })
  }

  // Focus first: an item may move it on, as Settings does.
  function handleAction(action: ContextMenuAction) {
    returnFocus()
    onAction(action)
  }

  function handleMenuKeys(event: ReactKeyboardEvent) {
    if (event.key === 'Escape' || event.key === 'Tab') {
      event.preventDefault()
      returnFocus()
      onClose()
      return
    }
    const items = menuItems(ref.current)
    const at = items.findIndex((item) => item === document.activeElement)
    const next = {
      ArrowDown: (at + 1) % items.length,
      ArrowUp: (Math.max(at, 0) - 1 + items.length) % items.length,
      Home: 0,
      End: items.length - 1,
    }[event.key]
    if (next === undefined) return
    event.preventDefault()
    items[next]?.focus()
  }

  useEffect(() => {
    function handleOutside(e: Event) {
      if (!(e.target instanceof Element) || ref.current?.contains(e.target)) return
      // Its own button closes it by itself; closed here, the click would open it again.
      const ownButton = `[${MENU_BUTTON_ATTRIBUTE}][aria-expanded="true"]`
      if (e.type === 'pointerdown' && e.target.closest(ownButton)) return
      onClose()
    }
    function handleKeyDown(e: KeyboardEvent) {
      if (e.key === 'Escape') onClose()
    }
    // On the way down: the canvas keeps presses and scrolls for its own panning,
    // so none of them would come back up to here.
    window.addEventListener('pointerdown', handleOutside, true)
    window.addEventListener('wheel', handleOutside, { capture: true, passive: true })
    document.addEventListener('keydown', handleKeyDown)
    return () => {
      window.removeEventListener('pointerdown', handleOutside, true)
      window.removeEventListener('wheel', handleOutside, true)
      document.removeEventListener('keydown', handleKeyDown)
    }
  }, [onClose])

  // On the page itself: inside the canvas it would open behind the step's settings.
  return createPortal(
    <div
      ref={ref}
      role="menu"
      aria-label={type === 'node' ? 'Step actions' : 'Canvas actions'}
      onKeyDown={handleMenuKeys}
      {...{ [OPEN_LAYER_ATTRIBUTE]: '' }}
      // Near an edge it moves in, so none of it is cut off.
      style={{
        left: `min(${x}px, calc(100vw - ${MENU_WIDTH + 8}px))`,
        top: `min(${y}px, calc(100vh - ${type === 'node' ? 260 : 130}px))`,
        width: MENU_WIDTH,
      }}
      className="nokey fixed z-[60] rounded-[10px] border border-border bg-card p-[5px] shadow-xl"
      onContextMenu={(e) => e.preventDefault()}
    >
      {type === 'node' ? (
        <>
          <MenuItem icon={Settings} label="Settings" onClick={() => handleAction('settings')} />
          {!trigger && !readOnly && (
            <MenuItem icon={Pencil} label="Rename" onClick={() => handleAction('rename')} />
          )}
          {canOpenCode && (
            <MenuItem
              icon={FileCode2}
              label="Open in Code"
              onClick={() => handleAction('open-code')}
            />
          )}
          {!trigger && (
            <>
              <Rule />
              {!readOnly && (
                <MenuItem
                  icon={Files}
                  label="Duplicate"
                  shortcut={`${mod}D`}
                  onClick={() => handleAction('duplicate')}
                />
              )}
              <MenuItem
                icon={Copy}
                label="Copy"
                shortcut={`${mod}C`}
                onClick={() => handleAction('copy')}
              />
            </>
          )}
          {!readOnly && (
            <>
              <Rule />
              <MenuItem
                icon={Trash2}
                label="Delete"
                shortcut="⌫"
                destructive
                onClick={() => handleAction('delete')}
              />
            </>
          )}
        </>
      ) : (
        <>
          {!readOnly && (
            <>
              <MenuItem
                icon={Plus}
                label="Add node"
                shortcut="A"
                onClick={() => handleAction('add')}
              />
              <MenuItem
                icon={ClipboardPaste}
                label="Paste"
                shortcut={`${mod}V`}
                onClick={() => handleAction('paste')}
              />
            </>
          )}
          <MenuItem
            icon={Maximize}
            label="Fit to screen"
            shortcut="F"
            onClick={() => handleAction('fit')}
          />
        </>
      )}
    </div>,
    document.body,
  )
}

function menuItems(menu: HTMLElement | null): HTMLElement[] {
  return menu ? [...menu.querySelectorAll<HTMLElement>('[role="menuitem"]')] : []
}

function Rule() {
  return <div role="separator" className="my-1 h-px bg-border" />
}

interface MenuItemProps {
  icon: ComponentType<{ className?: string }>
  label: string
  shortcut?: string
  destructive?: boolean
  onClick: () => void
}

function MenuItem({ icon: Icon, label, shortcut, destructive, onClick }: MenuItemProps) {
  return (
    <button
      type="button"
      role="menuitem"
      tabIndex={-1}
      onClick={onClick}
      className={`flex h-9 w-full items-center gap-2.5 rounded-md px-2.5 text-[13px] font-medium transition-colors hover:bg-muted focus-visible:bg-muted focus-visible:outline-none ${
        destructive ? 'text-destructive' : 'text-foreground'
      }`}
    >
      <Icon className="size-[15px]" />
      <span className="flex-1 text-left">{label}</span>
      {shortcut && <span className="text-xs font-normal text-muted-foreground">{shortcut}</span>}
    </button>
  )
}
