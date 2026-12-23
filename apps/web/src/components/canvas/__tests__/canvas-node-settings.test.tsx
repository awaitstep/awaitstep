import { act, fireEvent, render, screen } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import userEvent from '@testing-library/user-event'
import { keyContext } from '../../../lib/shortcuts/key-context'
import { parseDuration } from '../../ui/duration-input'
import { useCanvasLayoutStore } from '../../../stores/canvas-layout-store'
import { useWorkflowStore } from '../../../stores/workflow-store'
import { CanvasNodeSettings } from '../canvas-node-settings'

vi.mock('../../ui/code-editor', () => ({
  CodeEditor: ({ value }: { value: string }) => (
    <textarea aria-label="code" value={value} readOnly />
  ),
}))

const sleep = {
  id: 'nap',
  type: 'sleep',
  name: 'Nap',
  position: { x: 0, y: 0 },
  version: '1.0.0',
  provider: 'cloudflare',
  data: { duration: '10 seconds' },
}

beforeEach(() => {
  useWorkflowStore.getState().reset()
  useWorkflowStore.setState({
    kind: 'workflow',
    selectedNodeId: sleep.id,
    nodes: [{ id: sleep.id, type: sleep.type, position: sleep.position, data: { irNode: sleep } }],
    edges: [],
  } as never)
  useCanvasLayoutStore.getState().setInspectorOpen(true)
})

/**
 * A main-button press: Radix judges it outside once the click lands. A click made by a test is
 * not a trusted one, and Radix acts on those a microtask later, so the press waits for that.
 */
async function press(element: Element) {
  await act(async () => {
    fireEvent.pointerDown(element)
    fireEvent.click(element)
    await Promise.resolve()
  })
}

function settings() {
  return screen.getByRole('dialog', { name: 'Node settings' })
}

describe('a node’s settings beside it on the canvas', () => {
  it('keeps every key pressed in them from the canvas, so Backspace never deletes the node', () => {
    render(<CanvasNodeSettings />)
    const close = screen.getByRole('button', { name: 'Close' })
    // React Flow skips keys whose target sits in `.nokey`, as it skips fields.
    expect(close.closest('.nokey')).not.toBeNull()
  })

  it('lets ⌘S save from inside them, as from a field, unlike a modal dialog', () => {
    render(<CanvasNodeSettings />)
    const close = screen.getByRole('button', { name: 'Close' })
    expect(keyContext(close, document)).toEqual({ typing: true, inDialog: false })
    const modal = document.createElement('div')
    modal.setAttribute('role', 'dialog')
    const button = modal.appendChild(document.createElement('button'))
    document.body.appendChild(modal)
    expect(keyContext(button, document).inDialog).toBe(true)
    modal.remove()
  })

  it('stays open when the canvas is pressed, to pan or to pick, and leaves that to the canvas', async () => {
    const canvas = document.createElement('div')
    canvas.className = 'react-flow'
    document.body.appendChild(canvas)
    render(<CanvasNodeSettings />)
    expect(settings()).toBeInTheDocument()
    // Radix arms its outside-press listener on the next tick.
    await act(() => new Promise((resolve) => setTimeout(resolve, 50)))
    await press(canvas)
    expect(useCanvasLayoutStore.getState().inspectorOpen).toBe(true)
    const toolbar = document.body.appendChild(document.createElement('div'))
    await press(toolbar)
    expect(useCanvasLayoutStore.getState().inspectorOpen).toBe(false)
    canvas.remove()
    toolbar.remove()
  })
})

describe('keys in a list opened from the settings', () => {
  it('stay there: Backspace in the Method list never reaches the canvas, a save chord does', async () => {
    const request = {
      ...sleep,
      id: 'req',
      type: 'http_request',
      name: 'Ping',
      data: { method: 'GET', url: 'https://example.com' },
    }
    useWorkflowStore.setState({
      selectedNodeId: 'req',
      nodes: [
        { id: 'req', type: request.type, position: request.position, data: { irNode: request } },
      ],
    } as never)
    useCanvasLayoutStore.getState().setInspectorOpen(true)
    const canvasKeys = vi.fn()
    document.addEventListener('keydown', canvasKeys)
    render(<CanvasNodeSettings />)
    // No node is drawn in jsdom, so the popover sits detached, without pointer events.
    const user = userEvent.setup({ pointerEventsCheck: 0 })
    await user.click(screen.getByRole('combobox', { name: 'Method' }))
    const option = screen.getByRole('option', { name: 'POST' })
    fireEvent.keyDown(option, { key: 'Backspace' })
    expect(canvasKeys).not.toHaveBeenCalled()
    fireEvent.keyDown(option, { key: 's', metaKey: true })
    expect(canvasKeys).toHaveBeenCalledTimes(1)
    document.removeEventListener('keydown', canvasKeys)
  })
})

describe('a duration’s unit', () => {
  it('is one of its own words, never an inherited name', () => {
    expect(parseDuration('30s')).toEqual({ amount: 30, unit: 'second' })
    expect(parseDuration('5 constructor')).toBeNull()
  })
})
