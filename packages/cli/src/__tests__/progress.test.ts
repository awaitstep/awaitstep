import { describe, expect, it, vi } from 'vitest'
import { progressLine, startProgress } from '../progress.js'

describe('the line that shows a command is working', () => {
  it('never grows past the window, so it can always be drawn over', () => {
    const line = progressLine('*', 'Pulling acme/sales/eu/a-very-long-workflow-name…', 20, false)
    expect([...line].length).toBeLessThan(20)
    expect(line.endsWith('…')).toBe(true)
  })

  it('keeps control characters from a name out of the terminal', () => {
    expect(progressLine('*', 'Pulling a\u001b[2Jb\nc', 80, false)).toBe('* Pulling a[2Jb c')
  })

  it('is removed before anything else is printed, and writes nothing once done', () => {
    vi.useFakeTimers()
    const written: string[] = []
    const progress = startProgress({ write: (text) => written.push(text), columns: 40 }, false)
    progress.show('Pushing a')
    progress.done()
    expect(written.at(-1)).toBe('\r\u001b[2K')
    const count = written.length
    vi.advanceTimersByTime(1000)
    expect(written.length).toBe(count)
    vi.useRealTimers()
  })
})
