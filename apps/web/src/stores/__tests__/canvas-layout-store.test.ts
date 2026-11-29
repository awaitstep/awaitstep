// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { useCanvasLayoutStore } from '../canvas-layout-store'

beforeEach(() => {
  localStorage.clear()
  useCanvasLayoutStore.setState({ paletteOpen: true, inspectorOpen: true, codePreviewOpen: false })
})

describe('canvas layout store', () => {
  it('starts with the palette showing', () => {
    expect(useCanvasLayoutStore.getInitialState().paletteOpen).toBe(true)
  })

  it.each([
    ['shown on a wide window', true, true],
    ['hidden on a phone, where it would cover the graph', false, false],
  ])('resets the palette for the next canvas: %s', (_label, wide, shown) => {
    vi.stubGlobal('matchMedia', () => ({ matches: wide }))
    useCanvasLayoutStore.getState().setPaletteOpen(!shown)
    useCanvasLayoutStore.getState().resetPalette()
    expect(useCanvasLayoutStore.getState().paletteOpen).toBe(shown)
    vi.unstubAllGlobals()
  })

  it('toggles the palette without touching the inspector', () => {
    useCanvasLayoutStore.getState().togglePalette()
    expect(useCanvasLayoutStore.getState().paletteOpen).toBe(false)
    expect(useCanvasLayoutStore.getState().inspectorOpen).toBe(true)
    useCanvasLayoutStore.getState().setPaletteOpen(true)
    expect(useCanvasLayoutStore.getState().paletteOpen).toBe(true)
  })

  it('sets the inspector explicitly, so asking to see it never hides it', () => {
    useCanvasLayoutStore.getState().setInspectorOpen(false)
    expect(useCanvasLayoutStore.getState().inspectorOpen).toBe(false)
    useCanvasLayoutStore.getState().setInspectorOpen(true)
    useCanvasLayoutStore.getState().setInspectorOpen(true)
    expect(useCanvasLayoutStore.getState().inspectorOpen).toBe(true)
  })

  it('opens and closes the generated code preview explicitly', () => {
    useCanvasLayoutStore.getState().toggleCodePreview()
    expect(useCanvasLayoutStore.getState().codePreviewOpen).toBe(true)
    useCanvasLayoutStore.getState().setCodePreviewOpen(false)
    expect(useCanvasLayoutStore.getState().codePreviewOpen).toBe(false)
    expect(useCanvasLayoutStore.getState().inspectorOpen).toBe(true)
  })

  it('remembers nothing across reloads: a hidden inspector must not outlive the session', () => {
    useCanvasLayoutStore.getState().setInspectorOpen(false)
    useCanvasLayoutStore.getState().togglePalette()
    expect(localStorage.getItem('awaitstep-canvas')).toBeNull()
  })

  it('has no settings request left to leak: that travels in the URL now', () => {
    expect(Object.keys(useCanvasLayoutStore.getState())).not.toContain('settingsRequestedAt')
  })
})
