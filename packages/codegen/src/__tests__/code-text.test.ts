import { describe, expect, it } from 'vitest'
import {
  declaresBinding,
  deepestBracket,
  defaultFunctionHeader,
  maskNonCode,
  mentionsIdentifier,
  matchingBracket,
} from '../code-text.js'

describe('maskNonCode', () => {
  it('blanks comments and string contents, keeps code, length and newlines', () => {
    const code = 'const a = "export default"; // return\n/* return */ return `x ${a.b} y`;'
    const masked = maskNonCode(code)
    expect(masked.length).toBe(code.length)
    expect(masked).not.toContain('export default')
    expect(masked.match(/\breturn\b/g)).toHaveLength(1)
    // The template's expression is code and stays; its text does not.
    expect(masked).toContain('${a.b}')
    expect(masked).not.toContain(' y`')
    expect(masked.split('\n').length).toBe(code.split('\n').length)
  })

  it('handles escapes, an unterminated string, and a template nested in an expression', () => {
    expect(maskNonCode('"a\\"b" + c')).toBe('       + c')
    expect(maskNonCode('"open\nreturn 1')).toBe('     \nreturn 1')
    const nested = 'f(`a ${g(`b ${c}`)} d`)'
    const masked = maskNonCode(nested)
    expect(masked.length).toBe(nested.length)
    expect(masked).toContain('g(')
    expect(masked).toContain('${c}')
  })
})

describe('defaultFunctionHeader', () => {
  it('reads async, generator, named and anonymous declarations, and refuses other default exports', () => {
    expect(defaultFunctionHeader('export default async function fetch_user(')).toMatchObject({
      name: 'fetch_user',
      nameStart: 30,
      nameEnd: 40,
      paramsOpen: 40,
    })
    expect(defaultFunctionHeader('export default function* gen () {}')?.name).toBe('gen')
    expect(defaultFunctionHeader('export default function ({ env }) {}')?.name).toBeNull()
    expect(defaultFunctionHeader('export default async ({ env }) => 1')).toBeNull()
    expect(defaultFunctionHeader('export default handler')).toBeNull()
    expect(defaultFunctionHeader('return 1;')).toBeNull()
  })

  it('costs its length on a long run of whitespace after `function`, with no `(` to find', () => {
    // The regex it replaced backtracked cubically here: 4,000 spaces took 27 s.
    const text = 'export default function' + ' '.repeat(200_000) + '!'
    const started = Date.now()
    expect(defaultFunctionHeader(text)).toBeNull()
    expect(Date.now() - started).toBeLessThan(1_000)
  })
})

describe('matchingBracket', () => {
  it('finds the closing bracket at the same depth, or -1', () => {
    expect(matchingBracket('({ a: { b } }, c)', 0, '(', ')')).toBe(16)
    expect(matchingBracket('({ a: { b } }, c)', 1, '{', '}')).toBe(12)
    expect(matchingBracket('{ open', 0, '{', '}')).toBe(-1)
  })
})

describe('deepestBracket', () => {
  it('points at the first bracket reaching the deepest level', () => {
    expect(deepestBracket('a({[]})[[[ ]]]')).toEqual({ offset: 3, depth: 3 })
    expect(deepestBracket('plain')).toEqual({ offset: -1, depth: 0 })
  })

  it('counts a template’s ${ … } as code and its text as text', () => {
    expect(deepestBracket('`((( ${ ( } `')).toEqual({ offset: 8, depth: 2 })
  })

  it('does not let stray closers lower the depth below zero', () => {
    expect(deepestBracket(')))(((')).toEqual({ offset: 5, depth: 3 })
  })
})

describe('mentionsIdentifier', () => {
  it('finds a whole identifier, `$` names included', () => {
    expect(mentionsIdentifier('{"to":"{{$user.email}}"}', '$user')).toBe(true)
    expect(mentionsIdentifier('x = user + 1', 'user')).toBe(true)
  })

  it('does not find it inside a longer identifier', () => {
    expect(mentionsIdentifier('$users + a$user + user_2', '$user')).toBe(false)
    expect(mentionsIdentifier('username', 'user')).toBe(false)
    expect(mentionsIdentifier('anything', '')).toBe(false)
  })
})

describe('declaresBinding', () => {
  it.each([
    ['a const at the start', 'const Fetch = await flow.step("Fetch")', true],
    ['an indented let on a later line', 'await x;\n  let Fetch = 1;', true],
    ['a longer name that starts the same', 'const Fetch_2 = 1', false],
    ['the name only read', 'return Fetch;', false],
    ['the declaration inside a string on one line', 'log("const Fetch = 1")', false],
  ])('answers %s', (_what, code, expected) => {
    expect(declaresBinding(code, 'Fetch')).toBe(expected)
  })

  it('answers in linear time on a long run of newlines from user text', () => {
    // A Call Workflow's input is emitted raw (a save allows about 500k escaped newlines). A
    // pattern quadratic in the run takes seconds on 50k; a linear one takes milliseconds.
    const code = `const Run_instance = await start({ a: 1${'\n'.repeat(50_000)}});\nconst Run = 1;`
    const started = performance.now()
    expect(declaresBinding(code, 'Run')).toBe(true)
    expect(performance.now() - started).toBeLessThan(500)
  })
})
