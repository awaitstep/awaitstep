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

const OPENER = 'export default inline(async () => {'
const CLOSER = '})'
const INDENT = '  '

const OPENER_LINE = /^export\s+default\s+inline\(\s*(?:async\s*)?\(\s*\)\s*=>\s*\{\s*$/
const CLOSER_LINE = /^\}\s*\)\s*;?\s*$/
const HELPER_IMPORT = /^import\s*\{\s*inline\s*\}\s*from\s*(['"])([^'"]+)\1\s*;?\s*$/

/** Said above the function in every file written: why it is there and where the code goes. */
const ABOUT = [
  '// This step runs inline: its code is part of the workflow, with no retries and no saved result.',
  '// Write your logic inside inline(). It can read env, event and earlier nodes by name.',
  '// Later nodes can read the variables you declare in it.',
  '// Only imports go above it.',
]

const blank = (line: string) => line.trim() === ''

/** How many of the first lines are imports, and the blank lines among them. */
function importLines(lines: readonly string[]): number {
  let end = 0
  for (let at = 0; at < lines.length; at++) {
    const line = lines[at]!
    if (blank(line)) continue
    if (!/^import\b/.test(line)) break
    // A statement over several lines ends at its `from '…'`.
    while (
      at < lines.length - 1 &&
      !/from\s*['"][^'"]*['"]\s*;?\s*$/.test(lines[at]!) &&
      !/^import\s*['"][^'"]*['"]\s*;?\s*$/.test(lines[at]!)
    ) {
      at++
    }
    end = at + 1
  }
  return end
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
    ...lines.slice(head).map((line) => (blank(line) ? line : INDENT + line)),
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
  // The comment above the function, and the blank line before it, are the file's own. A comment
  // someone else wrote there is theirs: it goes with the code, first.
  const own: string[] = []
  while (head.length > 0 && (blank(head.at(-1)!) || head.at(-1)!.startsWith('//'))) {
    const line = head.pop()!
    if (!blank(line) && !ABOUT.includes(line)) own.unshift(line)
  }
  // Nothing but imports may sit above that: anything else would be lost from the step.
  if (importLines(head) !== head.length) return text
  const helper = head.findIndex((line) => HELPER_IMPORT.test(line))
  if (helper !== -1) head.splice(helper, 1)

  const body = lines.slice(opener + 1, closer)
  const filled = body.filter((line) => !blank(line))
  const indent = [INDENT, '\t'].find((lead) => filled.every((line) => line.startsWith(lead)))
  const code = indent ? body.map((line) => (blank(line) ? line : line.slice(indent.length))) : body
  return [...head, ...own, ...code].join('\n')
}
