/**
 * `code` with every comment and every string or template literal's text
 * replaced by spaces (newlines kept), so a scan for a keyword, a name or a
 * `return` sees only code — and, since the length is kept, every offset into
 * the result still points into `code`. A template literal keeps its `${ … }`
 * expressions, which are code. Regular expression literals are not
 * recognised (they cannot be told from division without a parser), so a
 * quote inside one may blank what follows it, as the comment stripper always
 * did.
 */
export function maskNonCode(code: string): string {
  const length = code.length
  const out: string[] = new Array<string>(length)
  const blank = (index: number): void => {
    out[index] = code[index] === '\n' ? '\n' : ' '
  }
  // Inside a template's `${ … }` the code frame counts braces so the `}`
  // that closes the expression is told from one inside it.
  type Frame = { kind: 'code'; depth: number } | { kind: 'template' }
  const stack: Frame[] = [{ kind: 'code', depth: 0 }]
  let i = 0
  while (i < length) {
    const frame = stack[stack.length - 1]!
    const char = code[i]!
    if (frame.kind === 'template') {
      if (char === '\\') {
        blank(i)
        if (i + 1 < length) blank(i + 1)
        i += 2
        continue
      }
      if (char === '`') {
        blank(i)
        i += 1
        stack.pop()
        continue
      }
      if (char === '$' && code[i + 1] === '{') {
        out[i] = '$'
        out[i + 1] = '{'
        i += 2
        stack.push({ kind: 'code', depth: 0 })
        continue
      }
      blank(i)
      i += 1
      continue
    }
    if (char === '/' && code[i + 1] === '/') {
      while (i < length && code[i] !== '\n') blank(i++)
      continue
    }
    if (char === '/' && code[i + 1] === '*') {
      const end = code.indexOf('*/', i + 2)
      const stop = end === -1 ? length : end + 2
      while (i < stop) blank(i++)
      continue
    }
    if (char === '"' || char === "'") {
      blank(i++)
      while (i < length) {
        const current = code[i]!
        if (current === '\\') {
          blank(i)
          if (i + 1 < length) blank(i + 1)
          i += 2
          continue
        }
        blank(i++)
        if (current === char || current === '\n') break
      }
      continue
    }
    if (char === '`') {
      blank(i++)
      stack.push({ kind: 'template' })
      continue
    }
    if (char === '{') {
      frame.depth += 1
    } else if (char === '}') {
      if (frame.depth === 0 && stack.length > 1) {
        out[i++] = '}'
        stack.pop()
        continue
      }
      frame.depth -= 1
    }
    out[i] = char
    i += 1
  }
  return out.join('')
}
