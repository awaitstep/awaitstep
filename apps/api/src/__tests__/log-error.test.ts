import { describe, expect, it } from 'vitest'
import { errorForLog } from '../lib/log-error.js'

const SECRET = 'sk-planted-secret'

describe('what a log line says of an error', () => {
  it.each([
    [new TypeError(SECRET), { error: 'TypeError' }],
    [
      Object.assign(new Error(SECRET), { code: '23505', detail: SECRET }),
      { error: 'Error', code: '23505' },
    ],
    [
      new Error(`insert … values (${SECRET})`, {
        cause: Object.assign(new Error(SECRET), { code: 'ECONNREFUSED' }),
      }),
      { error: 'Error', code: 'ECONNREFUSED' },
    ],
    [Object.assign(new Error(SECRET), { status: 403 }), { error: 'Error', code: '403' }],
    [Object.assign(new Error(SECRET), { code: `no such row: ${SECRET}` }), { error: 'Error' }],
    [Object.assign(new Error('x'), { name: `E ${SECRET}` }), { error: 'Error' }],
    [SECRET, { error: 'string' }],
    [null, { error: 'object' }],
  ])('is its kind and code, never its words (%#)', (error, expected) => {
    expect(errorForLog(error)).toEqual(expected)
    expect(JSON.stringify(errorForLog(error))).not.toContain(SECRET)
  })
})
