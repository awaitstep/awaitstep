/** The canvas's element for a node, which the settings popover is placed beside. */
function nodeElement(nodeId: string): HTMLElement | null {
  return document.querySelector<HTMLElement>(`.react-flow__node[data-id="${CSS.escape(nodeId)}"]`)
}

/**
 * On what a node shows when that is not its whole box: a compact step's icon,
 * its name, and the bar of buttons over it.
 */
export const NODE_PART_ATTRIBUTE = 'data-node-part'

/**
 * What the settings sit beside: as wide as everything the node shows, so they
 * cover none of it, and as tall as its body, so they point at the middle of it.
 */
export function nodeSettingsRect(nodeId: string): DOMRect | null {
  const node = nodeElement(nodeId)
  if (!node) return null
  const body = node.querySelector(`[${NODE_PART_ATTRIBUTE}="body"]`) ?? node
  const box = body.getBoundingClientRect()
  let { left, right } = box
  for (const part of node.querySelectorAll(`[${NODE_PART_ATTRIBUTE}]`)) {
    const rect = part.getBoundingClientRect()
    left = Math.min(left, rect.left)
    right = Math.max(right, rect.right)
  }
  return new DOMRect(left, box.top, right - left, box.height)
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

/** Focus moves into the open settings' name, all of it selected to type over. */
export function focusNodeName(): void {
  requestAnimationFrame(() => {
    const name = document.querySelector<HTMLInputElement>(
      '[data-node-settings] input[aria-label="Node name"]',
    )
    name?.focus()
    name?.select()
  })
}
