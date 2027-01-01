import { describe, expect, it } from 'vitest'
import { drawChecklist, pressKey, readKey, type Checklist } from '../checklist.js'

const start: Checklist = { at: 0, ticked: new Set([0, 2]) }
const after = (list: Checklist, ...keys: Parameters<typeof pressKey>[1][]) =>
  keys.reduce(
    (step, key) => {
      if (step.kind !== 'list') throw new Error('the list was already answered')
      return pressKey(step.list, key, 3)
    },
    { kind: 'list', list } as ReturnType<typeof pressKey>,
  )

describe('the list with ticks', () => {
  it('ticks and unticks the row the keys are on, and Enter gives the ticked rows in order', () => {
    expect(after(start, 'toggle', 'down', 'toggle', 'confirm')).toEqual({
      kind: 'picked',
      rows: [1, 2],
    })
  })

  it('wraps around at both ends', () => {
    expect(after(start, 'up')).toMatchObject({ list: { at: 2 } })
    expect(after(start, 'down', 'down', 'down')).toMatchObject({ list: { at: 0 } })
  })

  it('ticks every row with a, and none when every row is ticked', () => {
    expect(after(start, 'all', 'confirm')).toEqual({ kind: 'picked', rows: [0, 1, 2] })
    expect(after(start, 'all', 'all')).toMatchObject({ list: { ticked: new Set() } })
  })

  it('asks again rather than save nothing, and keeps what was there on Esc', () => {
    expect(after(start, 'all', 'all', 'confirm')).toMatchObject({
      kind: 'list',
      list: { note: 'Tick at least one, or press Esc to cancel.' },
    })
    expect(after(start, 'toggle', 'cancel')).toEqual({ kind: 'cancelled' })
  })

  it.each([
    ['up', false, 'up'],
    ['k', false, 'up'],
    ['down', false, 'down'],
    ['j', false, 'down'],
    ['space', false, 'toggle'],
    ['a', false, 'all'],
    ['return', false, 'confirm'],
    ['escape', false, 'cancel'],
    ['q', false, 'cancel'],
    ['c', true, 'cancel'],
    ['a', true, null],
    ['x', false, null],
    [undefined, false, null],
  ])('reads the key %s (ctrl %s) as %s', (name, ctrl, key) => {
    expect(readKey(name, ctrl)).toBe(key)
  })

  it('draws plain text where colour is off', () => {
    expect(
      drawChecklist(
        { at: 1, ticked: new Set([0]) },
        [{ name: 'Billing', detail: '(acme/billing)' }, { name: 'Ops' }],
        false,
      ),
    ).toEqual([
      '  [x] Billing (acme/billing)',
      '> [ ] Ops',
      'Up/Down: move · Space: tick · a: all · Enter: save · Esc: cancel',
    ])
  })

  const many = Array.from({ length: 28 }, (_, row) => ({ name: `Project ${row + 1}` }))

  it('shows only the rows that fit, always with the row the keys are on', () => {
    const drawn = drawChecklist({ at: 20, ticked: new Set([0, 20]) }, many, false, {
      columns: 80,
      rows: 12,
    })
    // Seven rows, the count and the hint: nothing scrolls out of a window of twelve.
    expect(drawn).toHaveLength(9)
    expect(drawn).toContain('> [x] Project 21')
    expect(drawn.at(-2)).toBe('18 to 24 of 28, 2 ticked')
    expect(
      drawChecklist({ at: 0, ticked: new Set() }, many, false, { columns: 80, rows: 12 })[0],
    ).toBe('> [ ] Project 1')
    expect(
      drawChecklist({ at: 27, ticked: new Set() }, many, false, { columns: 80, rows: 12 }).at(-3),
    ).toBe('> [ ] Project 28')
  })

  it('cuts every line to the window, so none wraps', () => {
    const long = [{ name: 'A'.repeat(52), detail: `(acme/${'a'.repeat(52)})` }, { name: 'Ops' }]
    for (const columns of [80, 40, 20]) {
      const drawn = drawChecklist(
        { at: 0, ticked: new Set(), note: 'Tick at least one, or press Esc to cancel.' },
        long,
        false,
        { columns, rows: 24 },
      )
      expect(Math.max(...drawn.map((line) => line.length))).toBeLessThan(columns)
    }
    expect(
      drawChecklist({ at: 1, ticked: new Set() }, long, false, { columns: 20, rows: 24 })[0],
    ).toBe('  [ ] AAAAAAAAAAAA…')
  })
})
