import { describe, expect, it } from 'vitest'
import { textLineStarts } from '../text-lines.js'

/** The lines of `code` that start inside a person's text. */
function textLines(code: string): string[] {
  const starts = textLineStarts(code)
  let at = 0
  return code.split('\n').filter((line) => {
    const isText = starts.has(at)
    at += line.length + 1
    return isText
  })
}

describe('textLineStarts', () => {
  it.each([
    ['plain code', 'const a = 1\nconst b = 2', []],
    ['a template literal', 'const t = `one\ntwo\nthree`\nsend(t)', ['two', 'three`']],
    ['an escaped backtick', 'const t = `a \\` b\ntext`\ncode()', ['text`']],
    ['an escaped line end in a template', 'const t = `a\\\ntext`\ncode()', ['text`']],
    ['code inside ${ }', 'const t = `a ${f({\n  x: 1,\n})} b\ntext`', ['text`']],
    [
      'a template inside ${ }',
      'const t = `${on ? `in\ntext` : ""}\nmore`',
      ['text` : ""}', 'more`'],
    ],
    ['a continued string', "const s = 'a\\\ntext'\ncode()", ["text'"]],
    ['a continued string with CRLF', "const s = 'a\\\r\ntext'\r\ncode()", ["text'\r"]],
    ['a backtick in a comment', '// a ` here\ncode()\n/* ` */\nmore()', []],
    ['a backtick in a string', 'const s = "`"\ncode()', []],
    ['a backtick in a regular expression', 'x.replace(/`/g, "")\nconst t = `a\ntext`', ['text`']],
    ['a quote in a regular expression', 'return /["\'`]/.test(x)\ncode()', []],
    ['a division after !', 'const p = `${a! / b!} (1/2)`\ncode()', []],
    ['a division after ++', 'const p = `${i++ / 2} a/b`\ncode()', []],
    ['a division after a letter past ASCII', 'const p = `${prixé / 2} (1/2)`\ncode()', []],
    ['a division after an object', 'const p = `${{ a: 1 }.a / 2} a/b`\ncode()', []],
    ['a division after a property named as a keyword', 'const p = `${row.in / 2} a/b`\ncode()', []],
    ['a division after a type', 'const p = `${<Array<X>>x / 2} a/b`\ncode()', []],
    ['a division after a call', 'const p = `${f(a) / 2} a/b`\ncode()', []],
    ['a regular expression after a comment', "s.replace(/* ticks */ /`/g, '')\ncode()", []],
    ['a regular expression after a line comment', '// fences\n/```/g.test(s)\ncode()', []],
    ['a regular expression after a condition', 'if (f(x)) /`/.test(y)\ncode()', []],
    ['a negated regular expression after a condition', 'if (x) !/`/.test(y)\ncode()', []],
    ['a regular expression in an arrow function', 'xs.map((x) => /`/.test(x))\ncode()', []],
    ['a regular expression after a block', 'if (x) { y() }\n/`/.test(y)\ncode()', []],
    ['a division', 'const r = a / b\nconst t = `a\ntext` + c / d', ['text` + c / d']],
  ])('finds the text lines of %s', (_, code, expected) => {
    expect(textLines(code)).toEqual(expected)
  })
})
