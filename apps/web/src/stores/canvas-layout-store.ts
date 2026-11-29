import { create } from 'zustand'
import { isPhoneLayout } from '../lib/phone-layout'

interface CanvasLayoutState {
  /**
   * The node palette shows: it does unless someone hid it. A phone starts with it
   * hidden, where it would cover the graph.
   */
  paletteOpen: boolean
  /**
   * The step inspector may show when a step is selected. A session choice, not
   * a stored one: a hidden inspector that outlived a reload left people
   * clicking steps and seeing nothing, with no hint why.
   */
  inspectorOpen: boolean
  /** The read-only preview of the code this graph generates. */
  codePreviewOpen: boolean
  /** The test run panel under the graph. */
  testRunOpen: boolean
  togglePalette: () => void
  setPaletteOpen: (open: boolean) => void
  /** Back to how a canvas starts, for the next one opened. */
  resetPalette: () => void
  setInspectorOpen: (open: boolean) => void
  toggleCodePreview: () => void
  setCodePreviewOpen: (open: boolean) => void
  setTestRunOpen: (open: boolean) => void
}

/**
 * Canvas panel visibility, the counterpart of the IDE layout store for the
 * toggles the unified top bar shows on the canvas (⌘B, ⌘J, and the code
 * preview).
 */
export const useCanvasLayoutStore = create<CanvasLayoutState>()((set, get) => ({
  paletteOpen: !isPhoneLayout(),
  inspectorOpen: true,
  codePreviewOpen: false,
  testRunOpen: false,
  togglePalette: () => set({ paletteOpen: !get().paletteOpen }),
  setPaletteOpen: (paletteOpen) => set({ paletteOpen }),
  resetPalette: () => set({ paletteOpen: !isPhoneLayout() }),
  setInspectorOpen: (inspectorOpen) => set({ inspectorOpen }),
  toggleCodePreview: () => set({ codePreviewOpen: !get().codePreviewOpen }),
  setCodePreviewOpen: (codePreviewOpen) => set({ codePreviewOpen }),
  setTestRunOpen: (testRunOpen) => set({ testRunOpen }),
}))
