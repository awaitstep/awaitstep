import { useMemo } from 'react'
import { OWN_KEYS_ATTRIBUTE } from '../../lib/shortcuts/key-context'
import { canvasElement, nodeSettingsRect, onCanvas } from '../../lib/canvas/node-settings-anchor'
import { editorPopupOpen } from '../../lib/monaco/editor-popup'
import { cn } from '../../lib/utils'
import { NodeSettingsPanel, type NodeWriter } from '../canvas/node-config-panel'
import { SETTINGS_CARD_CLASS } from '../canvas/node-settings/settings-frame'
import { Popover, PopoverAnchor, PopoverArrow, PopoverContent } from '../ui/popover'

const PADDING = { top: 12, right: 12, bottom: 76, left: 12 }
/** Off screen: a node the canvas is not drawing hides its settings rather than float at 0,0. */
const DETACHED = new DOMRect(-10000, -10000, 0, 0)

interface LocalNodeSettingsProps {
  nodeId: string
  /** Nothing can be changed: the program stopped, or a file can't be read. */
  readOnly: boolean
  writer: NodeWriter
  onClose: () => void
}

/**
 * The opened node's settings beside it, as the dashboard's canvas shows them:
 * the same form, without Delete and without a step's code, which is its file.
 * Changes go to `writer`; Save in the bar writes them to the node's file.
 */
export function LocalNodeSettings({ nodeId, readOnly, writer, onClose }: LocalNodeSettingsProps) {
  const anchor = useMemo(
    () => ({ current: { getBoundingClientRect: () => nodeSettingsRect(nodeId) || DETACHED } }),
    [nodeId],
  )
  const boundary = useMemo(() => canvasElement(nodeId), [nodeId])

  function handleOpenChange(next: boolean) {
    if (!next) onClose()
  }

  // A press on the canvas is the canvas's: a pan keeps the settings open, a click on another
  // node opens that one's.
  function handleInteractOutside(event: Event) {
    if (onCanvas(event.target)) event.preventDefault()
  }

  // Esc that closes an editor's suggestions is the editor's, not the settings'.
  function handleEscape(event: KeyboardEvent) {
    if (editorPopupOpen(event.target)) event.preventDefault()
  }

  // Keys pressed here are not the canvas's; the save chord goes on to the page.
  function handleKeyDown(event: React.KeyboardEvent) {
    const save = (event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 's'
    if (!save) event.stopPropagation()
  }

  return (
    <Popover open onOpenChange={handleOpenChange}>
      <PopoverAnchor virtualRef={anchor} />
      <PopoverContent
        side="right"
        align="start"
        sideOffset={12}
        collisionBoundary={boundary}
        collisionPadding={PADDING}
        // The node moves with every pan and zoom, which no resize or scroll reports.
        updatePositionStrategy="always"
        hideWhenDetached
        aria-label="Node settings"
        tabIndex={-1}
        {...{ [OWN_KEYS_ATTRIBUTE]: '' }}
        onEscapeKeyDown={handleEscape}
        onKeyDown={handleKeyDown}
        onInteractOutside={handleInteractOutside}
        className={cn('nokey', SETTINGS_CARD_CLASS)}
      >
        <div className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-xl">
          <NodeSettingsPanel
            nodeId={nodeId}
            readOnly={readOnly}
            writer={writer}
            onClose={onClose}
          />
        </div>
        <PopoverArrow />
      </PopoverContent>
    </Popover>
  )
}
