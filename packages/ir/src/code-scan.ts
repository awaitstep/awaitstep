/** Small scanners over code whose strings and comments are blank (`maskNonCode`). None backtracks. */

export function isWordChar(char: string | undefined): boolean {
  return char !== undefined && /[\w$]/.test(char)
}

/** The index of the first non-whitespace character at or after `from`. */
export function skipWhitespace(text: string, from: number): number {
  let i = from
  while (i < text.length && /\s/.test(text[i]!)) i += 1
  return i
}

/** The identifier starting at `from`, or an empty string. */
export function identifierAt(text: string, from: number): string {
  let i = from
  if (!/[A-Za-z_$]/.test(text[i] ?? '')) return ''
  while (isWordChar(text[i])) i += 1
  return text.slice(from, i)
}

/** The index of the bracket closing the one at `open`, or -1. */
export function matchingBracket(
  text: string,
  open: number,
  opener: string,
  closer: string,
): number {
  let depth = 0
  for (let i = open; i < text.length; i++) {
    if (text[i] === opener) depth += 1
    else if (text[i] === closer && --depth === 0) return i
  }
  return -1
}

/** Where the regular expression opened at `open` ends: its closing `/`, or its line's end when it has none. */
export function regexEnd(text: string, open: number): { end: number; closed: boolean } {
  let end = open + 1
  let inClass = false
  for (; end < text.length && text[end] !== '\n'; end++) {
    const char = text[end]
    if (char === '\\') end += 1
    else if (char === '[') inClass = true
    else if (char === ']') inClass = false
    else if (char === '/' && !inClass) return { end, closed: true }
  }
  return { end, closed: false }
}
