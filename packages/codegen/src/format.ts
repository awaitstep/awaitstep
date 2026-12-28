import { textLineStarts } from '@awaitstep/ir'

/**
 * Held code: code in which every line that starts inside a person's text begins with a mark, so
 * laying the code out line by line never touches the text. Code is scanned for its text once,
 * where it is generated; what nests it then moves only its own lines, however deep it goes, and
 * the marks are taken out at the end (`releaseText`). The line breaks stay, so a search that works
 * line by line reads held code as it reads any other. The mark is U+FFFE, which is no character;
 * a line that starts with one of its own gets the mark too, and so keeps it.
 */
const MARK = '\uFFFE'

export function holdText(code: string): string {
  const pieces: string[] = []
  let from = 0
  for (const start of textLineStarts(code)) {
    // One that starts with the mark itself is marked below.
    if (code[start] === MARK) continue
    pieces.push(holdNothing(code.slice(from, start)))
    from = start
  }
  pieces.push(holdNothing(code.slice(from)))
  return pieces.join(MARK)
}

/** `code` as held code without any text: what `holdText` gives when it finds none. */
export function holdNothing(code: string): string {
  return code.includes(MARK) ? code.replace(/(^|\n)(?=\uFFFE)/g, `$1${MARK}`) : code
}

export function releaseText(held: string): string {
  return held.includes(MARK) ? held.replace(/(^|\n)\uFFFE/g, '$1') : held
}

/** Each line of held code moved in by `spaces`. */
export function indentHeld(held: string, spaces: number): string {
  return held.replace(OPEN_LINE_RE, `$1${' '.repeat(spaces)}`)
}

/** The start of a line that is neither text nor blank. Every container runs it over all it holds. */
const OPEN_LINE_RE = /(^|\n)(?!\uFFFE)(?=[^\S\n]*\S)/g

/** How long held code is once released. Counted, not built: it is asked at every level of nesting. */
export function releasedLength(held: string): number {
  let marks = 0
  for (let at = held.indexOf(MARK); at !== -1 && at < held.length; at++) {
    if (held[at] === MARK && (at === 0 || held[at - 1] === '\n')) marks++
  }
  return held.length - marks
}

/** `code` moved in by `spaces`. The text of a multi-line string stays exactly as it was written. */
export function indent(code: string, spaces: number): string {
  return releaseText(indentHeld(holdText(code), spaces))
}

/** `code` without the indentation all its lines share. The text of a multi-line string neither counts nor moves. */
export function dedent(code: string): string {
  const lines = holdText(code).split('\n')
  let width = Infinity
  for (const line of lines) {
    if (line.startsWith(MARK) || !line.trim()) continue
    width = Math.min(width, /^[ \t]*/.exec(line)![0].length)
  }
  if (width === Infinity) width = 0
  return releaseText(
    lines.map((line) => (line.startsWith(MARK) ? line : line.slice(width))).join('\n'),
  )
}
