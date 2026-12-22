/** What the side bar offers under its views, folded or not. */
export interface SideBarTools {
  onVariables: () => void
  onExport: () => void
  canExport: boolean
  /** What Export writes, or why it is off. */
  exportTitle: string
}

/** Marks the Variables button, so its dialog can hand focus back. */
export const VARIABLES_BUTTON = 'data-ide-variables'

export function focusVariablesButton() {
  document.querySelector<HTMLElement>(`[${VARIABLES_BUTTON}]`)?.focus()
}
