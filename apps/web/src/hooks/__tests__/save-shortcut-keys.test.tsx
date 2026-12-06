// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, renderHook, screen } from '@testing-library/react'
import { Input } from '../../components/ui/input'
import { flushPendingEdits } from '../../lib/pending-edits'
import { useAppShortcuts } from '../use-app-shortcuts'
import { useIdeShortcuts } from '../use-ide-shortcuts'

afterEach(() => {
  cleanup()
  document.body.innerHTML = ''
})

/** A text field inside the given wrapper markup, returned focused. */
function fieldIn(wrapper: string): HTMLInputElement {
  document.body.innerHTML = wrapper.replace('<field/>', '<input id="field" />')
  const field = document.getElementById('field') as HTMLInputElement
  field.focus()
  return field
}

/** Ctrl+S on the field (jsdom is not a Mac); whether the browser was kept from it. */
function pressSave(field: HTMLElement): boolean {
  const event = new KeyboardEvent('keydown', {
    key: 's',
    code: 'KeyS',
    ctrlKey: true,
    bubbles: true,
    cancelable: true,
  })
  field.dispatchEvent(event)
  return event.defaultPrevented
}

describe('⌘S on the canvas', () => {
  it('saves from a field in the node panel, and keeps the browser from Save Page', () => {
    const save = vi.fn()
    renderHook(() => useAppShortcuts('canvas', { canvasSave: save }))
    const field = fieldIn('<aside data-own-keys><field/></aside>')
    expect(pressSave(field)).toBe(true)
    expect(save).toHaveBeenCalledOnce()
  })

  it('does not save from a dialog, but still keeps the browser from Save Page', () => {
    const save = vi.fn()
    renderHook(() => useAppShortcuts('canvas', { canvasSave: save }))
    const field = fieldIn('<div role="dialog"><field/></div>')
    expect(pressSave(field)).toBe(true)
    expect(save).not.toHaveBeenCalled()
  })
})

describe('⌘S in the Code view', () => {
  it('saves from a field in the node sheet, whose edits wait for Save', () => {
    const save = vi.fn()
    renderHook(() => useIdeShortcuts({ save }))
    const field = fieldIn('<div role="dialog" data-save-keys><field/></div>')
    expect(pressSave(field)).toBe(true)
    expect(save).toHaveBeenCalledOnce()
  })

  it('does not save from another dialog, but keeps the browser from Save Page', () => {
    const save = vi.fn()
    renderHook(() => useIdeShortcuts({ save }))
    const field = fieldIn('<div role="dialog"><field/></div>')
    expect(pressSave(field)).toBe(true)
    expect(save).not.toHaveBeenCalled()
  })
})

describe('typing still waiting to be written', () => {
  it('is written before a save shortcut reads the store', () => {
    const written = vi.fn()
    render(<Input debounceMs={300} value="" onChange={written} aria-label="Name" />)
    fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'Order' } })
    expect(written).not.toHaveBeenCalled()
    flushPendingEdits()
    expect(written).toHaveBeenCalledOnce()
    expect((written.mock.calls[0]![0] as { target: HTMLInputElement }).target.value).toBe('Order')
  })
})
