import { describe, expect, it } from 'vitest'
import { CALL_ID, checkCallReport, newCallId, OUTPUT_CHARS, type CallReport } from '../../index.js'

describe('checkCallReport', () => {
  const now = 1_796_408_430_000
  const real: CallReport = {
    v: 1,
    runId: 'call_abcdefghijkl',
    ticket: null,
    trigger: 'direct',
    startedAt: now - 1_200,
    durationMs: 1_000,
    params: '{"city":"paris"}',
    contentType: 'application/json',
    responseStatus: 200,
    statusText: 'OK',
    output: '{"city":"Paris"}',
    error: null,
  }

  it.each<[string, Partial<CallReport>]>([
    ['a call that was answered', {}],
    ['a ticketed call', { ticket: 'claims.signature' }],
    ['a schedule’s run, with no answer', { trigger: 'schedule', responseStatus: null, statusText: '', params: null, contentType: null }], // prettier-ignore
    ['a call that threw', { responseStatus: null, output: null, error: { name: 'TypeError', message: 'boom' } }], // prettier-ignore
    ['an id of its own making', { runId: newCallId() }],
  ])('takes %s', (_what, more) => {
    expect(checkCallReport({ ...real, ...more }, now)).toEqual({ ...real, ...more })
  })

  it('keeps only a report’s own fields', () => {
    const given = { ...real, organizationId: 'someone-elses', error: null, extra: { deep: true } }
    expect(checkCallReport(given, now)).toEqual(real)
    const thrown = { name: 'Error', message: 'm', stack: 'at secret()' }
    expect(checkCallReport({ ...real, error: thrown }, now)?.error).toEqual({ name: 'Error', message: 'm' }) // prettier-ignore
  })

  it.each<[string, unknown]>([
    ['nothing', null],
    ['a list', [real]],
    ['another version', { ...real, v: 2 }],
    ['an id that is not a call’s', { ...real, runId: 'order-42' }],
    ['an id too short to be unique', { ...real, runId: 'call_abc' }],
    ['a trigger only the app may say', { ...real, trigger: 'api' }],
    ['a start from the future', { ...real, startedAt: now + 3_600_000 }],
    ['a time as text', { ...real, durationMs: '1000' }],
    ['a negative time', { ...real, durationMs: -1 }],
    ['an output past what is kept', { ...real, output: 'x'.repeat(OUTPUT_CHARS + 1) }],
    ['a body past what is kept', { ...real, params: 'x'.repeat(100 * 1024 + 1) }],
    ['a status that is none', { ...real, responseStatus: 42 }],
    ['an empty ticket', { ...real, ticket: '' }],
    ['text that cannot be stored', { ...real, output: 'a\0b' }],
    ['an error that is not one', { ...real, error: 'boom' }],
  ])('refuses %s', (_what, given) => {
    expect(checkCallReport(given, now)).toBeNull()
  })

  it('makes ids no two calls share', () => {
    const ids = new Set(Array.from({ length: 200 }, newCallId))
    expect(ids.size).toBe(200)
    for (const id of ids) expect(id).toMatch(CALL_ID)
  })
})
