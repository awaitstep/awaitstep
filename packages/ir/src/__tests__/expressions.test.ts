import { describe, it, expect } from 'vitest'
import { parseExpressions, resolveExpressions, validateExpressionRefs } from '../expressions'

describe('parseExpressions', () => {
  it('parses a single expression', () => {
    const result = parseExpressions('Hello {{step1.result}}')
    expect(result).toHaveLength(1)
    expect(result[0]).toEqual({
      raw: '{{step1.result}}',
      nodeId: 'step1',
      path: ['result'],
    })
  })

  it('parses several expressions, with and without a path, in order', () => {
    const result = parseExpressions('{{a.x}} and {{b.y.0.z}} and {{c}} and {{my_step.out}}')
    expect(result.map((r) => [r.nodeId, r.path])).toEqual([
      ['a', ['x']],
      ['b', ['y', '0', 'z']],
      ['c', []],
      ['my_step', ['out']],
    ])
  })

  it('returns empty array for no expressions', () => {
    expect(parseExpressions('plain text')).toEqual([])
  })

  it('ignores malformed expressions', () => {
    expect(parseExpressions('{{ }}')).toEqual([])
    expect(parseExpressions('{{}}')).toEqual([])
    expect(parseExpressions('{{.path}}')).toEqual([])
    expect(parseExpressions('{{my-step.output}}')).toEqual([])
  })
})

describe('resolveExpressions', () => {
  it('resolves a single expression using default identity resolver', () => {
    const result = resolveExpressions('{{step1.result}}')
    expect(result).toBe('step1.result')
  })

  it('uses custom name resolver', () => {
    const resolver = (id: string) => `state['${id}']`
    const result = resolveExpressions('{{step1.x}}', resolver)
    expect(result).toBe("state['step1'].x")
  })

  it('resolves in interpolation context', () => {
    const result = resolveExpressions('{{step1.url}}', (id) => id, 'interpolation')
    expect(result).toBe('${step1.url}')
  })

  it('leaves text without expressions unchanged', () => {
    expect(resolveExpressions('no expressions here')).toBe('no expressions here')
  })
})

describe('validateExpressionRefs', () => {
  const allNodes = new Set(['step1', 'step2', 'step3'])

  it('passes for valid upstream reference', () => {
    const upstream = new Set(['step1'])
    const errors = validateExpressionRefs('{{step1.result}}', 'step2', upstream, allNodes)
    expect(errors).toEqual([])
  })

  it('errors on nonexistent node', () => {
    const upstream = new Set(['step1'])
    const errors = validateExpressionRefs('{{missing.result}}', 'step2', upstream, allNodes)
    expect(errors).toHaveLength(1)
    expect(errors[0]!.message).toContain('nonexistent')
  })

  it('errors on downstream reference', () => {
    const upstream = new Set(['step1'])
    const errors = validateExpressionRefs('{{step3.result}}', 'step2', upstream, allNodes)
    expect(errors).toHaveLength(1)
    expect(errors[0]!.message).toContain('downstream')
  })

  it('errors on self-reference', () => {
    const upstream = new Set(['step1'])
    const errors = validateExpressionRefs('{{step2.result}}', 'step2', upstream, allNodes)
    expect(errors).toHaveLength(1)
    expect(errors[0]!.message).toContain('current node')
  })

  it('returns multiple errors for multiple bad refs', () => {
    const upstream = new Set<string>()
    const errors = validateExpressionRefs(
      '{{missing.a}} + {{step3.b}}',
      'step1',
      upstream,
      allNodes,
    )
    expect(errors).toHaveLength(2)
  })

  describe('reserved refs', () => {
    it.each(['{{event.payload.recipients}}', '{{env.RESEND_API_KEY}}', '{{trigger.userId}}'])(
      'passes %s without a node of that name',
      (text) => {
        expect(validateExpressionRefs(text, 'step1', new Set<string>(), allNodes)).toEqual([])
      },
    )

    it('still flags genuine bad refs alongside reserved ones', () => {
      const errors = validateExpressionRefs(
        '{{event.payload.x}} + {{missing.y}}',
        'step1',
        new Set(),
        allNodes,
      )
      expect(errors).toHaveLength(1)
      expect(errors[0]!.nodeId).toBe('missing')
    })
  })
})

describe('validateExpressionRefs by node name', () => {
  const all = new Set(['0of2ji3lqt72', 'say1'])
  const idByName = new Map([
    ['sample_step', '0of2ji3lqt72'],
    ['say_hello', 'say1'],
  ])

  it('accepts a node’s variable name as well as its id', () => {
    const upstream = new Set(['0of2ji3lqt72'])
    expect(
      validateExpressionRefs('{{sample_step.result}}', 'say1', upstream, all, idByName),
    ).toEqual([])
    expect(
      validateExpressionRefs('{{0of2ji3lqt72.result}}', 'say1', upstream, all, idByName),
    ).toEqual([])
  })

  it('still refuses a downstream or unknown name, quoting it as written', () => {
    const upstream = new Set<string>()
    expect(
      validateExpressionRefs('{{say_hello.sip}}', '0of2ji3lqt72', upstream, all, idByName)[0]!
        .message,
    ).toBe('Expression references downstream node "say_hello"')
    expect(validateExpressionRefs('{{nope.x}}', 'say1', upstream, all, idByName)[0]!.message).toBe(
      'Expression references nonexistent node "nope"',
    )
  })
})
