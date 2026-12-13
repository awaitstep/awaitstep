/**
 * Whether a key in a code editor is closing its own popup (suggestions,
 * parameter hints). Editors draw these outside themselves, so an Esc meant
 * for one must not close the dialog or popover the editor sits in.
 */
export function editorPopupOpen(target: EventTarget | null): boolean {
  if (!(target instanceof Element) || !target.closest('.monaco-editor')) return false
  return document.querySelector('.suggest-widget.visible, .parameter-hints-widget.visible') !== null
}
