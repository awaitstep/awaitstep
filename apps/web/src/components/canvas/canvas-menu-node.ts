import { createContext, useContext } from 'react'

/** On the button that opened a node's menu: a press on it is the button's, not an outside click. */
export const MENU_BUTTON_ATTRIBUTE = 'data-canvas-menu-button'

interface CanvasMenuNode {
  /** The node whose menu is open, for its own buttons to stay up beside it. */
  nodeId: string | null
  close: () => void
}

export const CanvasMenuNodeContext = createContext<CanvasMenuNode>({
  nodeId: null,
  close: () => {},
})

export function useCanvasMenuNode(): CanvasMenuNode {
  return useContext(CanvasMenuNodeContext)
}
