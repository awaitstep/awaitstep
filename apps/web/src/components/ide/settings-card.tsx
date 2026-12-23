import { useId, useMemo, type KeyboardEvent as ReactKeyboardEvent, type ReactNode } from 'react'
import { usePhoneLayout } from '../../hooks/use-phone-layout'
import { editorPopupOpen } from '../../lib/monaco/editor-popup'
import {
  DOCKED_LAYER_ATTRIBUTE,
  OWN_KEYS_ATTRIBUTE,
  SAVE_KEYS_ATTRIBUTE,
} from '../../lib/shortcuts/key-context'
import { SETTINGS_CARD_CLASS } from '../canvas/node-settings/settings-frame'
import { BottomSheet } from '../ui/bottom-sheet'
import { Popover, PopoverAnchor, PopoverArrow, PopoverContent } from '../ui/popover'

/** Its edits wait for the workspace's Save, so ⌘S inside it saves as it does beside it. */
const KEY_ATTRIBUTES = {
  [OWN_KEYS_ATTRIBUTE]: '',
  [DOCKED_LAYER_ATTRIBUTE]: '',
  [SAVE_KEYS_ATTRIBUTE]: '',
}

interface SettingsCardProps {
  /** What it was opened from: it sits against this, and focus goes back there. */
  anchor: HTMLElement
  title: string
  readOnly: boolean
  side: 'right' | 'bottom'
  align: 'start' | 'end'
  onClose: () => void
  children: ReactNode
}

/**
 * A node's settings in Code, in the card the canvas opens beside a node; on a
 * phone, a bottom sheet. Open for as long as it is mounted.
 */
export function SettingsCard({
  anchor,
  title,
  readOnly,
  side,
  align,
  onClose,
  children,
}: SettingsCardProps) {
  const phone = usePhoneLayout()
  const hintId = useId()
  const virtualRef = useMemo(() => ({ current: anchor }), [anchor])

  function handleOpenChange(open: boolean) {
    if (!open) onClose()
  }

  // The button that opened it closes it too: its own click does that.
  function handleInteractOutside(event: Event) {
    if (event.target instanceof Node && anchor.contains(event.target)) event.preventDefault()
  }

  // Esc that closes an editor's suggestions is the editor's, not the settings'.
  function handleEscape(event: KeyboardEvent) {
    if (editorPopupOpen(event.target)) event.preventDefault()
  }

  // The card takes focus itself, so opening it does not select the step's name.
  function handleOpenAutoFocus(event: Event) {
    event.preventDefault()
    if (event.currentTarget instanceof HTMLElement) event.currentTarget.focus()
  }

  // Back to its button, unless a press elsewhere has already moved focus.
  function handleCloseAutoFocus(event: Event) {
    event.preventDefault()
    if (document.activeElement && document.activeElement !== document.body) return
    const button = anchor.matches('button') ? anchor : anchor.querySelector('button')
    button?.focus()
  }

  // A key typed here is not for what lies under it; chords still reach the workspace.
  function handleKeyDown(event: ReactKeyboardEvent) {
    if (!event.metaKey && !event.ctrlKey) event.stopPropagation()
  }

  if (phone) {
    return (
      <BottomSheet open onOpenChange={handleOpenChange} title={title}>
        <div className="flex h-[70dvh] min-h-0 flex-col" {...KEY_ATTRIBUTES}>
          {children}
        </div>
      </BottomSheet>
    )
  }

  return (
    <Popover open onOpenChange={handleOpenChange}>
      <PopoverAnchor virtualRef={virtualRef} />
      <PopoverContent
        side={side}
        align={align}
        aria-label={title}
        aria-describedby={hintId}
        tabIndex={-1}
        {...KEY_ATTRIBUTES}
        onOpenAutoFocus={handleOpenAutoFocus}
        onCloseAutoFocus={handleCloseAutoFocus}
        onEscapeKeyDown={handleEscape}
        onInteractOutside={handleInteractOutside}
        onKeyDown={handleKeyDown}
        className={SETTINGS_CARD_CLASS}
      >
        <span id={hintId} className="sr-only">
          {readOnly ? 'Read-only.' : 'Changes wait for Save.'}
        </span>
        <div className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-xl">{children}</div>
        <PopoverArrow />
      </PopoverContent>
    </Popover>
  )
}
