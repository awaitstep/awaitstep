import { create } from 'zustand'
import { browserStorage } from './ssr-safe-storage'
import type { AskedVariables } from '../lib/workflows/env-vars'
import { useWorkflowStore } from './workflow-store'

/** How much of each step the canvas draws: its card, or only its icon and name. */
export type CanvasDensity = 'detailed' | 'compact'

/**
 * The tool bar's own views: the steps to add, the bindings, the canvas
 * coloured by the last run, the generated code, and the environment variables.
 */
export type CanvasTool = 'add-step' | 'bindings' | 'last-run' | 'code' | 'variables'

const DENSITY_KEY = 'awaitstep-canvas-density'

function storedDensity(): CanvasDensity {
  return browserStorage().getItem(DENSITY_KEY) === 'compact' ? 'compact' : 'detailed'
}

interface CanvasLayoutState {
  /** One at a time: they open in the same place, so a new one takes over from the last. */
  openTool: CanvasTool | null
  /** Variables were typed and not saved: kept while their card is closed, asked about on leaving. */
  variablesEdited: boolean
  setVariablesEdited: (edited: boolean) => void
  /** Names to add to the card's list in that workflow, for the person to give a value. */
  variablesAsked: (AskedVariables & { workflowId: string }) | null
  /** Opens the card with them. */
  askForVariables: (asked: (AskedVariables & { workflowId: string }) | null) => void
  /** The selected step's settings show. Only ever asked for: picking another step closes them. */
  inspectorOpen: boolean
  /** The test run panel under the graph. */
  testRunOpen: boolean
  /** The person's own choice, remembered in this browser; the workflow is not changed by it. */
  density: CanvasDensity
  setDensity: (density: CanvasDensity) => void
  /** Where the next step picked from the list goes; null for the middle of the view. */
  addStepAt: { x: number; y: number } | null
  showTool: (tool: CanvasTool, addStepAt?: { x: number; y: number }) => void
  toggleTool: (tool: CanvasTool) => void
  /** Closes `tool` if it is the one open, or whichever is. */
  closeTool: (tool?: CanvasTool) => void
  /** Closes the lists that hang off the tool bar, as a press elsewhere does. */
  closeToolLists: () => void
  /** Closes every tool with a panel of its own, for a check's result to show. */
  closeToolPanels: () => void
  setInspectorOpen: (open: boolean) => void
  setTestRunOpen: (open: boolean) => void
}

/** The wide cards hold the space a step's settings open in. */
export function coversSettings({ openTool }: Pick<CanvasLayoutState, 'openTool'>): boolean {
  return openTool === 'code' || openTool === 'variables'
}

/** A tool with a panel is open. Last run only colours the canvas. */
export function isToolPanelOpen({ openTool }: Pick<CanvasLayoutState, 'openTool'>): boolean {
  return openTool !== null && openTool !== 'last-run'
}

/**
 * Canvas panel visibility, the counterpart of the IDE layout store for the
 * canvas's tool bar and its keys (⌘B, ⌘J).
 */
export const useCanvasLayoutStore = create<CanvasLayoutState>()((set, get) => ({
  openTool: null,
  variablesEdited: false,
  setVariablesEdited: (variablesEdited) => set({ variablesEdited }),
  variablesAsked: null,
  askForVariables: (variablesAsked) =>
    set({ variablesAsked, ...(variablesAsked && { openTool: 'variables' }) }),
  inspectorOpen: false,
  testRunOpen: false,
  density: storedDensity(),
  setDensity: (density) => {
    browserStorage().setItem(DENSITY_KEY, density)
    set({ density })
  },
  addStepAt: null,
  showTool: (openTool, addStepAt) => set({ openTool, addStepAt: addStepAt ?? null }),
  toggleTool: (tool) => set({ openTool: get().openTool === tool ? null : tool, addStepAt: null }),
  closeTool: (tool) => {
    if (!tool || get().openTool === tool) set({ openTool: null })
  },
  closeToolLists: () => {
    const { openTool } = get()
    if (openTool === 'add-step' || openTool === 'bindings') set({ openTool: null })
  },
  closeToolPanels: () => {
    if (isToolPanelOpen(get())) set({ openTool: null })
  },
  setInspectorOpen: (inspectorOpen) => set({ inspectorOpen }),
  setTestRunOpen: (testRunOpen) => set({ testRunOpen }),
}))

// However the selection moves (a click, a new step, a paste), the settings
// open are the last step's: whoever wants the next one's opens them after.
useWorkflowStore.subscribe((state, previous) => {
  if (state.selectedNodeId !== previous.selectedNodeId) {
    useCanvasLayoutStore.setState({ inspectorOpen: false })
  }
})
