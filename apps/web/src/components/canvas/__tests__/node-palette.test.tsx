import { beforeEach, describe, expect, it, vi } from 'vitest'
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { NodeDefinition } from '@awaitstep/ir'
import { useCanvasLayoutStore } from '../../../stores/canvas-layout-store'
import { NodePalette } from '../node-palette'

const STEP = { id: 'step', name: 'Step', description: 'Run custom code.' } as NodeDefinition
const BRANCH = { id: 'branch', name: 'Branch', description: 'Conditional logic.' } as NodeDefinition

vi.mock('../use-palette-groups', () => ({
  BUILTIN_IDS: new Set(['step', 'branch']),
  usePaletteGroups: () => ({
    groups: [{ key: 'core', label: 'Core', nodes: [STEP, BRANCH] }],
    customNodes: new Map(),
  }),
}))

function renderPalette() {
  const onAddNode = vi.fn()
  render(<NodePalette onAddNode={onAddNode} onBrowseMarketplace={vi.fn()} />)
  return { onAddNode }
}

beforeEach(() => {
  useCanvasLayoutStore.setState(useCanvasLayoutStore.getInitialState())
})

describe('the canvas node palette', () => {
  it('lists the nodes as soon as the canvas opens, with no button to open it first', () => {
    renderPalette()
    expect(screen.getByRole('button', { name: /Step/ })).toBeVisible()
    expect(screen.getByRole('button', { name: /Branch/ })).toBeVisible()
    expect(screen.queryByRole('button', { name: 'Add node' })).not.toBeInTheDocument()
  })

  it('does not take the focus from the canvas when it opens', () => {
    renderPalette()
    expect(screen.getByRole('textbox', { name: 'Search nodes' })).not.toHaveFocus()
  })

  it.each([
    ['a click', (row: HTMLElement) => userEvent.click(row)],
    [
      'Enter on the focused row',
      async (row: HTMLElement) => {
        row.focus()
        await userEvent.keyboard('{Enter}')
      },
    ],
  ])('adds a node on %s', async (_label, pick) => {
    const { onAddNode } = renderPalette()
    await pick(screen.getByRole('button', { name: /Branch/ }))
    expect(onAddNode).toHaveBeenCalledExactlyOnceWith('branch')
  })

  it('adds a node on Space, once however long it is held', () => {
    const { onAddNode } = renderPalette()
    const row = screen.getByRole('button', { name: /Step/ })
    fireEvent.keyDown(row, { key: ' ' })
    fireEvent.keyDown(row, { key: ' ', repeat: true })
    expect(onAddNode).toHaveBeenCalledExactlyOnceWith('step')
  })

  it('leaves ⌘↵ to save: a focused row adds nothing', () => {
    const { onAddNode } = renderPalette()
    fireEvent.keyDown(screen.getByRole('button', { name: /Step/ }), { key: 'Enter', metaKey: true })
    expect(onAddNode).not.toHaveBeenCalled()
  })

  it.each([
    ['a click', (row: HTMLElement) => userEvent.click(row)],
    [
      'a drag',
      async (row: HTMLElement) => {
        row.focus()
        fireEvent.dragEnd(row)
      },
    ],
  ])('gives the focus back after %s, so Space on the canvas adds nothing more', async (_l, use) => {
    const { onAddNode } = renderPalette()
    const row = screen.getByRole('button', { name: /Step/ })
    await use(row)
    onAddNode.mockClear()
    expect(row).not.toHaveFocus()
    await userEvent.keyboard(' {Enter}')
    expect(onAddNode).not.toHaveBeenCalled()
  })

  it('leaves a key another shortcut took alone', async () => {
    renderPalette()
    act(() => useCanvasLayoutStore.getState().togglePalette())
    const taken = new KeyboardEvent('keydown', { key: 'a', bubbles: true, cancelable: true })
    taken.preventDefault()
    act(() => void window.dispatchEvent(taken))
    expect(useCanvasLayoutStore.getState().paletteOpen).toBe(false)
  })

  it('hands the node type to a drag onto the canvas', () => {
    renderPalette()
    const setData = vi.fn()
    fireEvent.dragStart(screen.getByRole('button', { name: /Step/ }), {
      dataTransfer: { setData },
    })
    expect(setData).toHaveBeenCalledWith('application/awaitstep-node-type', 'step')
  })

  it('goes away when the Nodes pane is hidden, and A brings it back on its search', async () => {
    renderPalette()
    act(() => useCanvasLayoutStore.getState().togglePalette())
    expect(screen.queryByRole('button', { name: /Step/ })).not.toBeInTheDocument()
    await userEvent.keyboard('a')
    await waitFor(() => expect(screen.getByRole('textbox', { name: 'Search nodes' })).toHaveFocus())
  })
})
