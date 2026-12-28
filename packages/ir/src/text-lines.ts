import { isWordChar, regexEnd } from './code-scan.js'

const CONTINUED_LINE_RE = /\\\r?\n/
/** Words a value follows, so a `/` after one opens a regular expression. */
const BEFORE_VALUE = new Set(
  'return typeof case in of instanceof yield await void delete throw new else do'.split(' '),
)
/** Words whose parentheses hold a condition: a statement follows the `)`, not an operator. */
const BEFORE_CONDITION = new Set(['if', 'while', 'for', 'with'])

/** Whether a character that is no space belongs to a name or a number: past ASCII, every one is taken to. */
function inWord(char: string | undefined): boolean {
  return isWordChar(char) || (char !== undefined && char > '\x7f' && !/\s/.test(char))
}

/**
 * The offsets in `code` where a line starts inside text a person wrote: in a
 * template literal, or in a string after a backslash that continues it on the
 * next line. Spaces put there or taken away change the text itself, so
 * whatever lays code out leaves those lines alone. A line that starts inside
 * a template's `${ … }` is code. One pass over the code, no parser: a `/` is
 * told from a regular expression by whether a value came just before it.
 */
export function textLineStarts(code: string): ReadonlySet<number> {
  return code.includes('`') || CONTINUED_LINE_RE.test(code) ? scan(code, false) : new Set()
}

/** One line of a piece of code, and whether it starts in the code itself: not in text, nor in a comment. */
export interface CodeLine {
  text: string
  isCode: boolean
}

/** The lines of `code`, for a search that reads statements line by line. */
export function codeLines(code: string): CodeLine[] {
  const plain = !/`|\/\*/.test(code) && !CONTINUED_LINE_RE.test(code)
  const starts = plain ? new Set<number>() : scan(code, true)
  let at = 0
  return code.split('\n').map((text) => {
    const isCode = !starts.has(at)
    at += text.length + 1
    return { text, isCode }
  })
}

/** Where a line starts inside text and, with `comments`, inside a comment. */
function scan(code: string, comments: boolean): ReadonlySet<number> {
  const starts = new Set<number>()
  const length = code.length
  // One entry per nested template and per `${ … }`, which holds the brackets open in it: whether what
  // stands behind the closing one is a value.
  type Frame = { kind: 'code'; closesValue: boolean[] } | { kind: 'template' }
  const stack: Frame[] = [{ kind: 'code', closesValue: [] }]
  /** Whether the code read last, comments and spaces aside, ends a value. */
  let value = false
  /** That code's last word, or its last character. */
  let last = ''
  // Up to here a `/` is known to open no regular expression: its line has no `/` to close one.
  let divides = 0
  /** Past the escape at `at`; a line it continues on starts inside the text. */
  const escaped = (at: number): number => {
    const next = code[at + 1] === '\r' && code[at + 2] === '\n' ? at + 2 : at + 1
    if (code[next] === '\n') starts.add(next + 1)
    return next + 1
  }
  const read = (token: string, endsValue: boolean): void => {
    last = token
    value = endsValue
  }
  let i = 0
  while (i < length) {
    const frame = stack[stack.length - 1]!
    const char = code[i]!
    const next = code[i + 1]
    if (frame.kind === 'template') {
      if (char === '\\') {
        i = escaped(i)
        continue
      }
      if (char === '`') {
        stack.pop()
        read(char, true)
      } else if (char === '$' && next === '{') {
        stack.push({ kind: 'code', closesValue: [] })
        read('${', false)
        i += 1
      } else if (char === '\n') starts.add(i + 1)
      i += 1
      continue
    }
    if (/\s/.test(char)) {
      i += 1
    } else if (char === '/' && next === '/') {
      const end = code.indexOf('\n', i)
      i = end === -1 ? length : end
    } else if (char === '/' && next === '*') {
      const end = code.indexOf('*/', i + 2)
      const past = end === -1 ? length : end + 2
      if (comments) {
        // Only as far as the comment goes: there can be many on one line.
        for (let at = i; at < past; at += 1) if (code[at] === '\n') starts.add(at + 1)
      }
      i = past
    } else if (inWord(char)) {
      const from = i
      while (inWord(code[i])) i += 1
      const word = code.slice(from, i)
      // `row.in` is a property, not the keyword.
      if (last === '.') read('', true)
      // `for await (`: the parentheses are the loop's.
      else if (!(word === 'await' && last === 'for')) read(word, !BEFORE_VALUE.has(word))
    } else if (char === '"' || char === "'") {
      i += 1
      while (i < length && code[i] !== char && code[i] !== '\n') {
        i = code[i] === '\\' ? escaped(i) : i + 1
      }
      i += 1
      read(char, true)
    } else if (char === '`') {
      stack.push({ kind: 'template' })
      i += 1
    } else if (char === '/') {
      const regex = value || i < divides ? null : regexEnd(code, i)
      if (regex && !regex.closed) divides = regex.end
      i = regex?.closed ? regex.end + 1 : i + 1
      read(char, regex?.closed === true)
    } else if ((char === '+' || char === '-') && next === char) {
      // `i++` is a value still; `++i` is none yet.
      read(char + char, value)
      i += 2
    } else {
      if (char === '(') {
        frame.closesValue.push(!BEFORE_CONDITION.has(last))
        read(char, false)
      } else if (char === '[') {
        frame.closesValue.push(true)
        read(char, false)
      } else if (char === '{') {
        // An object where a value is due, else a block.
        frame.closesValue.push(/^(?:[(,=:[?&|]|\$\{|return)$/.test(last))
        read(char, false)
      } else if (char === '}' && frame.closesValue.length === 0 && stack.length > 1) {
        stack.pop()
      } else if (char === ')' || char === ']' || char === '}') {
        read(char, frame.closesValue.pop() ?? char !== '}')
      } else if (char === '!' && value && next !== '=') {
        // `row!`: the value it was.
        read(char, true)
      } else if (char === '>') {
        // `=>` starts a value; `Array<number>` ends a type.
        read(char, last !== '=')
      } else if (char === '.') {
        // `1. / 2`
        read(char, value)
      } else {
        read(char, false)
      }
      i += 1
    }
  }
  return starts
}
