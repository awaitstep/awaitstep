import { describe, expect, it } from 'vitest'
import {
  boundedText,
  KEY_HEADER,
  reportCredentials,
  SIGNATURE_HEADER,
  signedHeaders,
  TIMESTAMP_HEADER,
  verifiedKey,
} from '../../index.js'

const NOW = 1_796_408_430_000
const creds = { key: 'eyJ3b3JrZmxvdyI6IncifQ', secret: 'c2lnbmF0dXJl' }
const secretFor = (key: string) => (key === creds.key ? creds.secret : undefined)
const reader = (headers: Record<string, string>) => (name: string) => headers[name]

describe('signed requests', () => {
  it('names the key a request was signed with', async () => {
    const headers = await signedHeaders(creds, 'run-report', '{"a":1}', NOW)
    expect(await verifiedKey(secretFor, reader(headers), 'run-report', '{"a":1}', NOW + 1000)).toBe(creds.key) // prettier-ignore
    expect(Object.values(headers).join(' ')).not.toContain(creds.secret)
  })

  it.each<
    [
      string,
      (h: Record<string, string>) => {
        headers?: Record<string, string>
        kind?: 'flush'
        body?: string
        now?: number
        secret?: string
      },
    ]
  >([
    ['another body', () => ({ body: '{"a":2}' })],
    ['another kind of request', () => ({ kind: 'flush' })],
    ['a time 6 minutes ago', () => ({ now: NOW + 6 * 60_000 })],
    ['a time 6 minutes ahead', () => ({ now: NOW - 6 * 60_000 })],
    ['another secret', () => ({ secret: 'b3RoZXI' })],
    ['a moved time', (h) => ({ headers: { ...h, [TIMESTAMP_HEADER]: String(NOW + 1) } })],
    ['another key id', (h) => ({ headers: { ...h, [KEY_HEADER]: 'b3RoZXI' } })],
    ['a key id with a colon', (h) => ({ headers: { ...h, [KEY_HEADER]: 'a:b' } })],
    [
      'a signature that is no hex',
      (h) => ({ headers: { ...h, [SIGNATURE_HEADER]: 'z'.repeat(64) } }),
    ],
    ['a time that is no number', (h) => ({ headers: { ...h, [TIMESTAMP_HEADER]: '1e3' } })],
    ['no headers', () => ({ headers: {} })],
  ])('refuses %s', async (_what, change) => {
    const signed = await signedHeaders(creds, 'run-report', '{"a":1}', NOW)
    const c = change(signed)
    const known = (key: string) => (c.secret && key === creds.key ? c.secret : secretFor(key))
    expect(await verifiedKey(known, reader(c.headers ?? signed), c.kind ?? 'run-report', c.body ?? '{"a":1}', c.now ?? NOW)).toBeNull() // prettier-ignore
  })

  it('asks for no secret when the request is plainly not ours', async () => {
    let asked = 0
    const counting = () => {
      asked++
      return creds.secret
    }
    await verifiedKey(counting, reader({}), 'flush', '', NOW)
    const old = await signedHeaders(creds, 'flush', '', NOW - 3_600_000)
    await verifiedKey(counting, reader(old), 'flush', '', NOW)
    expect(asked).toBe(0)
  })

  it('takes a secret that is looked up asynchronously', async () => {
    const headers = await signedHeaders(creds, 'flush', 'x', NOW)
    expect(await verifiedKey(async () => creds.secret, reader(headers), 'flush', 'x', NOW)).toBe(creds.key) // prettier-ignore
  })

  it.each<[string, string | undefined]>([
    ['nothing', undefined],
    ['one part', 'onlyonepart'],
    ['three parts', 'a.b.c'],
    ['an empty part', 'a.'],
    ['a part that is no key id', 'a:b.c'],
  ])('reads no credentials from %s', (_what, token) => {
    expect(reportCredentials(token)).toBeNull()
  })

  it('reads a token as a key id and a secret', () => {
    expect(reportCredentials('abc-_1.def')).toEqual({ key: 'abc-_1', secret: 'def' })
  })

  it('stops reading a body at its limit', async () => {
    const stream = (text: string) => new Response(text).body
    expect(await boundedText(stream('12345'), 5)).toBe('12345')
    expect(await boundedText(stream('123456'), 5)).toBeNull()
    expect(await boundedText(null, 5)).toBe('')
  })
})
