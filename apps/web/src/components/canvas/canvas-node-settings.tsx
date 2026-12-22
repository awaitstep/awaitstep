import { useMemo } from 'react'
import { DOCKED_LAYER_ATTRIBUTE, OWN_KEYS_ATTRIBUTE } from '../../lib/shortcuts/key-context'
import { usePhoneLayout } from '../../hooks/use-phone-layout'
import { coversSettings, useCanvasLayoutStore } from '../../stores/canvas-layout-store'
import { useWorkflowStore } from '../../stores/workflow-store'
import { BottomSheet } from '../ui/bottom-sheet'
import { Popover, PopoverAnchor, PopoverArrow, PopoverContent } from '../ui/popover'
import { cn } from '../../lib/utils'
import { SETTINGS_CARD_CLASS } from './node-settings/settings-frame'
import { NodeConfigPanel } from './node-config-panel'
import {
  canvasElement,
  focusNodeSettingsButton,
  nodeSettingsRect,
  onCanvas,
} from '../../lib/canvas/node-settings-anchor'
import { editorPopupOpen } from '../../lib/monaco/editor-popup'

const SETTINGS_PADDING = { top: 12, right: 12, bottom: 76, left: 12 }

/** Off screen: a node the canvas is not drawing hides its settings rather than float at 0,0. */
const DETACHED = new DOMRect(-10000, -10000, 0, 0)

/**
 * The selected node's settings, beside it on the canvas (48m). The popover
 * follows the node as the canvas moves and flips to the node's other side
 * near the edge; on a phone the same settings open in a bottom sheet.
 */
export function CanvasNodeSettings() {
  const selectedNodeId = useWorkflowStore((s) => s.selectedNodeId)
  const inspectorOpen = useCanvasLayoutStore((s) => s.inspectorOpen)
  const covered = useCanvasLayoutStore(coversSettings)
  const phone = usePhoneLayout()
  // A wide card takes the screen's side; the settings wait behind it.
  const open = !!selectedNodeId && inspectorOpen && !covered

  const anchor = useMemo(
    () => ({
      current: {
        getBoundingClientRect: () =>
          (selectedNodeId && nodeSettingsRect(selectedNodeId)) || DETACHED,
      },
    }),
    [selectedNodeId],
  )
  // Flip, shift and the height left are measured against the canvas, not the window.
  const boundary = useMemo(
    () => (selectedNodeId ? canvasElement(selectedNodeId) : null),
    [selectedNodeId],
  )

  function handleOpenChange(next: boolean) {
    if (!next) useCanvasLayoutStore.getState().setInspectorOpen(false)
  }

  // A press on the canvas is the canvas's to judge: a pan keeps the settings
  // open, a click on another node or the empty pane changes the selection
  // (which closes them) unless the node can't be left yet.
  function handleInteractOutside(event: Event) {
    if (onCanvas(event.target)) event.preventDefault()
  }

  // Esc that closes an editor's suggestions is the editor's, not the settings'.
  function handleEscape(event: KeyboardEvent) {
    if (editorPopupOpen(event.target)) {
      event.preventDefault()
      return
    }
    if (selectedNodeId) focusNodeSettingsButton(selectedNodeId)
  }

  // Keys pressed here, or in a list or picker opened from here (portalled,
  // but inside in React's tree), are not the canvas's: Backspace in the
  // Method list must not delete the node, nor ⌘Z undo the canvas. Save
  // chords go on to the canvas's ⌘↵ listener; the app's own shortcuts
  // listen before this and are unaffected.
  function handleKeyDown(event: React.KeyboardEvent) {
    if (!isSaveChord(event)) event.stopPropagation()
  }

  function handleCloseAutoFocus(event: Event) {
    // Nothing triggered it, so there is nowhere to send focus back to; Esc does it itself.
    event.preventDefault()
  }

  function handleOpenAutoFocus(event: Event) {
    // A click on a node keeps the keys on the canvas; Settings moves focus in itself.
    event.preventDefault()
  }

  if (!selectedNodeId) return null

  if (phone) {
    return (
      <BottomSheet open={open} onOpenChange={handleOpenChange} title="Node settings">
        <div
          onKeyDown={handleKeyDown}
          className="nokey flex h-[70dvh] min-h-0 flex-col"
          {...{ [OWN_KEYS_ATTRIBUTE]: '', [DOCKED_LAYER_ATTRIBUTE]: '' }}
        >
          <NodeConfigPanel />
        </div>
      </BottomSheet>
    )
  }

  return (
    <Popover open={open} onOpenChange={handleOpenChange}>
      <PopoverAnchor virtualRef={anchor} />
      <PopoverContent
        side="right"
        align="start"
        sideOffset={12}
        collisionBoundary={boundary}
        // Clear of Test workflow along the bottom.
        collisionPadding={SETTINGS_PADDING}
        // The node moves with every pan and zoom, which no resize or scroll reports.
        updatePositionStrategy="always"
        hideWhenDetached
        aria-label="Node settings"
        data-node-settings=""
        tabIndex={-1}
        {...{ [OWN_KEYS_ATTRIBUTE]: '', [DOCKED_LAYER_ATTRIBUTE]: '' }}
        onOpenAutoFocus={handleOpenAutoFocus}
        onCloseAutoFocus={handleCloseAutoFocus}
        onEscapeKeyDown={handleEscape}
        onKeyDown={handleKeyDown}
        onInteractOutside={handleInteractOutside}
        // `nokey`: React Flow ignores keys pressed here, so Backspace never deletes the node.
        className={cn('nokey', SETTINGS_CARD_CLASS)}
      >
        <div className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-xl">
          <NodeConfigPanel />
        </div>
        <PopoverArrow />
      </PopoverContent>
    </Popover>
  )
}

function isSaveChord(event: React.KeyboardEvent): boolean {
  return (
    (event.metaKey || event.ctrlKey) && (event.key === 'Enter' || event.key.toLowerCase() === 's')
  )
}
