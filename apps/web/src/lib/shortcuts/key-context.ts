import { isTypingTarget } from '../typing-target'
import type { DispatchContext } from './dispatcher'

/**
 * Marks a panel that handles its own keys (Esc closes it): single keys pressed
 * inside one are not the app's, as in a field. Chords still are: ⌘S saves.
 */
export const OWN_KEYS_ATTRIBUTE = 'data-own-keys'

/**
 * Marks a dialog whose edits wait for the workspace's Save (Code's node
 * sheet): ⌘S inside it saves, as it does beside it.
 */
export const SAVE_KEYS_ATTRIBUTE = 'data-save-keys'

/**
 * Marks a popup that floats over the page while open (the canvas's right-click
 * menu): no app shortcut runs while one is shown, wherever focus is.
 */
export const OPEN_LAYER_ATTRIBUTE = 'data-open-layer'

/**
 * Marks a popover or sheet that stays open beside what it edits while the
 * page is used (a canvas node's settings). Keys pressed inside it are as keys
 * in a field: single keys are its own, chords (⌘S, ⌘↵) still save. It does
 * not hold back the app's shortcuts elsewhere, as an open menu does.
 */
export const DOCKED_LAYER_ATTRIBUTE = 'data-docked-layer'

/** Where the key landed, if inside one of these, it belongs there. */
const OWNS_KEYS = [
  '[role="dialog"]',
  '[role="alertdialog"]',
  '[role="menu"]',
  '[role="menubar"]',
  '[role="listbox"]',
].join(', ')

/**
 * Popups open anywhere on the page. Radix menus and selects portal to the
 * body, outside whatever opened them, and keep focus on their trigger or on
 * themselves; either way the next Esc, letter or arrow is theirs.
 */
const OPEN_LAYERS = [
  '[role="menu"][data-state="open"]',
  '[role="listbox"][data-state="open"]',
  '[data-radix-popper-content-wrapper]',
  `[${OPEN_LAYER_ATTRIBUTE}]`,
].join(', ')

/**
 * Plain keys in these are typing or picking: a select's trigger types ahead to
 * an option, a panel with its own keys closes on Esc. Chords still reach the app.
 */
const PICKS_WITH_KEYS = `[data-ide-text-input], [role="combobox"], [${OWN_KEYS_ATTRIBUTE}]`

function closest(target: EventTarget | null, selector: string): boolean {
  const element = target as Element | null
  return typeof element?.closest === 'function' && element.closest(selector) !== null
}

/**
 * Whether `target` sits in a layer that keeps its keys (`selector`, a dialog
 * by default) other than a docked one. A docked popover is a dialog to
 * assistive tech, but a key in it is a key in a field, not in a modal.
 */
export function inKeyOwningLayer(
  target: EventTarget | null,
  selector: string = OWNS_KEYS,
): boolean {
  const element = target as Element | null
  if (typeof element?.closest !== 'function') return false
  const owner = element.closest(selector)
  if (!owner) return false
  const docked = element.closest(`[${DOCKED_LAYER_ATTRIBUTE}]`)
  return !(docked && owner.contains(docked))
}

/** Whether a popup that holds back the app's shortcuts is open: any but a docked one. */
function hasOpenLayer(page: ParentNode): boolean {
  for (const layer of page.querySelectorAll(OPEN_LAYERS)) {
    if (!layer.querySelector(`[${DOCKED_LAYER_ATTRIBUTE}]`)) return true
  }
  return false
}

/** What the dispatcher needs to know about where a key was pressed. */
export function keyContext(target: EventTarget | null, page: ParentNode): DispatchContext {
  return {
    typing: isTypingTarget(target) || closest(target, PICKS_WITH_KEYS),
    inDialog: inKeyOwningLayer(target) || hasOpenLayer(page),
  }
}
