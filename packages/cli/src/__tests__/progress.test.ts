import { describe, expect, it, vi } from 'vitest'
import { progressLine, startProgress } from '../progress.js'

describe('the line that shows a command is working', () => {
  const pushing = {
    before: 'Pushing ',
    path: 'flows/acme/sales/eu/order-paid',
    after: ' (2 of 6)…',
  }

  it.each([80, 34, 24, 12, 4])('never grows past a window of %i columns', (columns) => {
    expect([...progressLine('*', pushing, columns, false)].length).toBeLessThan(columns)
  })

  it('cuts the start of the folder first, so the workflow stays readable', () => {
    expect(progressLine('*', pushing, 34, false)).toBe('* Pushing …u/order-paid (2 of 6)…')
    expect(progressLine('*', pushing, 80, false)).toBe(
      '* Pushing flows/acme/sales/eu/order-paid (2 of 6)…',
    )
  })

  it('keeps control characters from a name out of the terminal', () => {
    const line = progressLine('*', { before: 'Pulling ', path: 'a\u001b[2Jb\nc' }, 80, false)
    expect(line).toBe('* Pulling a[2Jb c')
  })

  it('is removed before anything else is printed, and writes nothing once done', () => {
    vi.useFakeTimers()
    const written: string[] = []
    const progress = startProgress({ write: (text) => written.push(text), columns: 40 }, false)
    progress.show({ before: 'Pushing a' })
    progress.done()
    expect(written.at(-1)).toBe('\r\u001b[2K')
    const count = written.length
    vi.advanceTimersByTime(1000)
    expect(written.length).toBe(count)
    vi.useRealTimers()
  })
})
