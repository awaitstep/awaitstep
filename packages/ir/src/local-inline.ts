/**
 * An inline step's code as a file someone edits: its lines run in the
 * workflow's own body, so on their own they are no module (`return` at the
 * top, names from earlier nodes). On disk they sit in a function the file
 * exports, with the imports above it:
 *
 *     import { inline } from '<helpers>'
 *     import { total } from '#modules/sums'
 *
 *     export default inline(async () => {
 *       return total(orders)
 *     })
 *
 * The wrapper is only there on disk. `wrapInlineCode` and `unwrapInlineCode`
 * are each other's inverse, so a folder nobody edited reads as unchanged.
 */

import { codeLines, textLineStarts } from './text-lines.js'

const OPENER = 'export default inline(async () => {'
const CLOSER = '})'
const INDENT = '  '

const OPENER_LINE = /^export\s+default\s+inline\(\s*(?:async\s*)?\(\s*\)\s*=>\s*\{\s*$/
const CLOSER_LINE = /^\}\s*\)\s*;?\s*$/
/** What may follow a statement on its line: a `;` and a comment. */
const LINE_END = String.raw`\s*;?\s*(?:\/\/.*|\/\*(?:(?!\*\/).)*\*\/\s*)?$`
const HELPER_IMPORT = new RegExp(
  String.raw`^import\s*\{\s*inline\s*,?\s*\}\s*from\s*(['"])[^'"]+\1` + LINE_END,
)
/** The line an import statement ends on: its module, then `with { … }` if it has one. */
const IMPORT_END = new RegExp(
  String.raw`(?:^import|\bfrom|^\}\s*from)\s*(['"])[^'"]*\1(?:\s*with\s*\{[^{}]*\})?` + LINE_END,
)
/** A line an import statement starts on: `import(…)` and `import.meta` are no statement. */
const IMPORT_START = /^import(?![\w$])(?!\s*[(.])/
/** A line inside the braces of an import over several lines: names, and nothing else. */
// Every name but the last ends in its comma, so a line that is no list of names is given up on at once.
const IMPORT_NAMES =
  /^\s*(?:[\w$]+(?:\s+as\s+[\w$]+)?\s*,\s*)*(?:[\w$]+(?:\s+as\s+[\w$]+)?\s*)?(?:\/\/.*)?$/

/** Said above the function in every file written: why it is there and where the code goes. */
const ABOUT = [
  '// This step runs inline: its code is part of the workflow, with no retries and no saved result.',
  '// Write your logic inside inline(). It can read env, event and earlier nodes by name.',
  '// Later nodes can read the variables you declare in it.',
  '// Only imports go above it.',
]

const blank = (line: string) => line.trim() === ''

/**
 * How many of the first lines are imports, and the blank lines among them.
 * An import it can't see the end of is none: it stays with the code, which
 * is sent as it is either way.
 */
function importLines(lines: readonly string[]): number {
  let end = 0
  for (let at = 0; at < lines.length; at++) {
    const line = lines[at]!
    if (blank(line)) continue
    if (!IMPORT_START.test(line)) break
    let last = at
    while (!IMPORT_END.test(lines[last]!)) {
      last++
      // Only the names being imported sit between the first line and the last.
      if (last >= lines.length) return end
      if (!IMPORT_END.test(lines[last]!) && !IMPORT_NAMES.test(lines[last]!)) return end
    }
    at = last
    end = at + 1
  }
  return end
}

/** The lines of a piece of code, each with whether it starts in the code itself and not inside text. */
function codeLinesOf(lines: readonly string[]): { line: string; inCode: boolean }[] {
  const inText = textLineStarts(lines.join('\n'))
  let at = 0
  return lines.map((line) => {
    const inCode = !inText.has(at)
    at += line.length + 1
    return { line, inCode }
  })
}

/** An inline step's code as the file holding it, with `helpers` the module `inline` comes from. */
export function wrapInlineCode(code: string, helpers: string): string {
  const lines = code.split('\n')
  const head = importLines(lines)
  return [
    `import { inline } from '${helpers}'`,
    ...lines.slice(0, head),
    '',
    ...ABOUT,
    OPENER,
    // A line that starts inside text over several lines is that text: spaces there would change it.
    ...codeLinesOf(lines.slice(head)).map(({ line, inCode }) =>
      blank(line) || !inCode ? line : INDENT + line,
    ),
    CLOSER,
    '',
  ].join('\n')
}

/**
 * The code an inline step's file holds: the lines inside its function, after
 * the imports above it. A file with no such function is the code as it is.
 */
export function unwrapInlineCode(text: string): string {
  const lines = text.split('\n')
  const opener = lines.findIndex((line) => OPENER_LINE.test(line))
  if (opener === -1) return text
  let closer = lines.length - 1
  while (closer > opener && blank(lines[closer]!)) closer--
  if (closer <= opener || !CLOSER_LINE.test(lines[closer]!)) return text

  const head = lines.slice(0, opener)
  // Every line around the code must start as code. One that starts inside a comment or text that
  // an earlier line opened is not what it reads as, and taking lines out around it could turn
  // what the file shows as a comment into code that runs.
  const starts = codeLines(text)
  const around = [...starts.slice(0, opener + 1), ...starts.slice(closer)]
  if (around.some((line) => !line.isCode)) return text

  // The comment above the function, and the blank line before it, are the file's own. A comment
  // someone else wrote above the function is theirs: it goes with the code, first. One between
  // the names of an import stays where it is.
  const own: string[] = []
  let open = false
  for (let at = 0; at < head.length; at++) {
    const line = head[at]!
    if (open || !line.startsWith('//')) {
      if (open) open = !IMPORT_END.test(line)
      else open = IMPORT_START.test(line) && !IMPORT_END.test(line)
      continue
    }
    if (!ABOUT.includes(line)) own.push(line)
    head.splice(at--, 1)
  }
  while (head.length > 0 && blank(head.at(-1)!)) head.pop()
  // Nothing but imports may sit above that: anything else would be lost from the step.
  if (importLines(head) !== head.length) return text
  const helper = head.findIndex((line) => HELPER_IMPORT.test(line))
  if (helper !== -1) head.splice(helper, 1)

  const body = codeLinesOf(lines.slice(opener + 1, closer))
  const laidOut = body.filter(({ line, inCode }) => inCode && !blank(line))
  const indent = [INDENT, '\t'].find((lead) => laidOut.every(({ line }) => line.startsWith(lead)))
  const code = body.map(({ line, inCode }) =>
    indent && inCode && !blank(line) ? line.slice(indent.length) : line,
  )
  return [...head, ...own, ...code].join('\n')
}

/**
 * Whether a file means to hold an inline step's code in `inline()` and is not
 * written so that it can be read: the code would be sent function and all.
 */
export function isUnreadInlineFile(text: string): boolean {
  return /^export\s+default\s+inline\b/m.test(text) && unwrapInlineCode(text) === text
}
