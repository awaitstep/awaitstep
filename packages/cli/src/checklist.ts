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

/** `text` cut to `width` characters, ending in … where something was cut. */
const cut = (text: string, width: number) =>
  text.length <= width ? text : `${text.slice(0, Math.max(0, width - 1))}…`

const HINT = 'Up/Down: move · Space: tick · a: all · Enter: save · Esc: cancel'

/** The window the list is drawn in; without one, every row is drawn whole. */
export interface ChecklistWindow {
  columns: number
  rows: number
}

/**
 * The lines to draw: the row the keys act on is marked and coloured, ticked rows are green.
 * In a window, no line is wider than it (a wrapped line can't be drawn over), and only the rows
 * that fit are shown, moving with the row the keys are on, with a count of the rest.
 */
export function drawChecklist(
  list: Checklist,
  rows: readonly ChecklistRow[],
  colour: boolean,
  window?: ChecklistWindow,
): string[] {
  // One column is left free: a line that fills the last one wraps in some terminals.
  const width = window ? Math.max(8, window.columns - 1) : Infinity
  // Room for the hint, the note, the count and the line the terminal keeps for its cursor.
  const fits = window ? Math.max(1, window.rows - 5) : rows.length
  const shown = Math.min(rows.length, fits)
  const from = Math.max(0, Math.min(list.at - Math.floor(shown / 2), rows.length - shown))
  const lines = rows.slice(from, from + shown).map((row, offset) => {
    const index = from + offset
    const here = index === list.at
    const on = list.ticked.has(index)
    const box = on ? paint(32, '[x]', colour) : '[ ]'
    // "> [x] " takes six columns.
    const text = cut(row.detail ? `${row.name} ${row.detail}` : row.name, width - 6)
    const name = text.slice(0, row.name.length)
    const detail = text.slice(row.name.length)
    return `${here ? paint(36, '>', colour) : ' '} ${box} ${here ? paint(36, name, colour) : name}${
      detail ? paint(2, detail, colour) : ''
    }`
  })
  if (shown < rows.length) {
    lines.push(
      paint(
        2,
        cut(`${from + 1} to ${from + shown} of ${rows.length}, ${list.ticked.size} ticked`, width),
        colour,
      ),
    )
  }
  lines.push(paint(2, cut(HINT, width), colour))
  if (list.note) lines.push(paint(33, cut(list.note, width), colour))
  return lines
}
