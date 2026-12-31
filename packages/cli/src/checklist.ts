/** A list with ticks, moved through with the arrow keys: what is shown and what each key does. */
export interface Checklist {
  /** The row the keys act on. */
  at: number
  ticked: ReadonlySet<number>
  /** Shown under the list after Enter with nothing ticked. */
  note?: string
}

export interface ChecklistRow {
  name: string
  /** Shown dimmed after the name. */
  detail?: string
}

export type ChecklistKey = 'up' | 'down' | 'toggle' | 'all' | 'confirm' | 'cancel'

export type ChecklistStep =
  { kind: 'list'; list: Checklist } | { kind: 'picked'; rows: number[] } | { kind: 'cancelled' }

/** The key pressed, from what a terminal sends for it; null for any other. */
export function readKey(name: string | undefined, ctrl = false): ChecklistKey | null {
  if (ctrl) return name === 'c' || name === 'd' ? 'cancel' : null
  switch (name) {
    case 'up':
    case 'k':
      return 'up'
    case 'down':
    case 'j':
      return 'down'
    case 'space':
      return 'toggle'
    case 'a':
      return 'all'
    case 'return':
    case 'enter':
      return 'confirm'
    case 'escape':
    case 'q':
      return 'cancel'
    default:
      return null
  }
}

/** The list after a key. Up and down wrap around; `a` ticks every row, or none when all are. */
export function pressKey(list: Checklist, key: ChecklistKey, rows: number): ChecklistStep {
  const { at, ticked } = list
  switch (key) {
    case 'up':
      return { kind: 'list', list: { at: (at - 1 + rows) % rows, ticked } }
    case 'down':
      return { kind: 'list', list: { at: (at + 1) % rows, ticked } }
    case 'toggle': {
      const next = new Set(ticked)
      if (!next.delete(at)) next.add(at)
      return { kind: 'list', list: { at, ticked: next } }
    }
    case 'all': {
      const every = ticked.size === rows
      return {
        kind: 'list',
        list: { at, ticked: new Set(every ? [] : Array.from({ length: rows }, (_, row) => row)) },
      }
    }
    case 'confirm':
      // Nothing ticked would leave a repository that pulls nothing: asked again instead.
      if (ticked.size === 0) {
        return {
          kind: 'list',
          list: { at, ticked, note: 'Tick at least one, or press Esc to cancel.' },
        }
      }
      return { kind: 'picked', rows: [...ticked].sort((a, b) => a - b) }
    case 'cancel':
      return { kind: 'cancelled' }
  }
}

const paint = (code: number, text: string, colour: boolean) =>
  colour ? `\u001b[${code}m${text}\u001b[0m` : text

/** The lines to draw: the row the keys act on is marked and coloured, ticked rows are green. */
export function drawChecklist(
  list: Checklist,
  rows: readonly ChecklistRow[],
  colour: boolean,
): string[] {
  const lines = rows.map((row, index) => {
    const here = index === list.at
    const on = list.ticked.has(index)
    const box = on ? paint(32, '[x]', colour) : '[ ]'
    const name = here ? paint(36, row.name, colour) : row.name
    const detail = row.detail ? ` ${paint(2, row.detail, colour)}` : ''
    return `${here ? paint(36, '>', colour) : ' '} ${box} ${name}${detail}`
  })
  lines.push(paint(2, 'Up/Down: move · Space: tick · a: all · Enter: save · Esc: cancel', colour))
  if (list.note) lines.push(paint(33, list.note, colour))
  return lines
}
