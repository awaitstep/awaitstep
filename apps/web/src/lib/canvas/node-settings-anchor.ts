/** The canvas's element for a node, which the settings popover is placed beside. */
export function nodeElement(nodeId: string): HTMLElement | null {
  return document.querySelector<HTMLElement>(`.react-flow__node[data-id="${CSS.escape(nodeId)}"]`)
}

/** The canvas a node is drawn on: its settings stay inside it, never over the bars around it. */
export function canvasElement(nodeId: string): HTMLElement | null {
  return nodeElement(nodeId)?.closest<HTMLElement>('.react-flow') ?? null
}

/** Whether a pointer or focus event landed on the canvas: a node, the pane, its controls or minimap. */
export function onCanvas(target: EventTarget | null): boolean {
  return target instanceof Element && target.closest('.react-flow') !== null
}

/** Focus goes back to the node's Settings button, where the settings were closed from. */
export function focusNodeSettingsButton(nodeId: string): void {
  nodeElement(nodeId)?.querySelector<HTMLElement>('[data-node-settings-button]')?.focus()
}

/** Focus moves into the open settings, once they are drawn. */
export function focusNodeSettings(): void {
  requestAnimationFrame(() => {
    document.querySelector<HTMLElement>('[data-node-settings]')?.focus()
  })
}
