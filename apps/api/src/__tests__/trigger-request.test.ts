import { describe, expect, it } from 'vitest'
import { triggerRequestOf } from '../lib/trigger-request.js'

describe('triggerRequestOf', () => {
  it.each(['POST', 'PUT', 'PATCH'] as const)('sends a %s trigger the body as it came', (method) => {
    expect(triggerRequestOf(method, { params: { a: 1 }, body: '{"a":1}' })).toEqual({
      ok: true,
      method,
      body: '{"a":1}',
    })
  })

  it.each(['GET', 'DELETE'] as const)('moves the inputs into the query string for %s', (method) => {
    expect(
      triggerRequestOf(method, {
        params: { limit: 5, on: true, tags: ['a', 'b'], skip: null },
        body: '{}',
        query: 'x=1',
      }),
    ).toEqual({ ok: true, method, query: 'x=1&limit=5&on=true&tags=a&tags=b' })
  })

  it.each([
    ['a nested object', { order: { id: 1 } }],
    ['a list body', [1, 2]],
  ])('refuses %s for a GET trigger', (_name, params) => {
    expect(triggerRequestOf('GET', { params }).ok).toBe(false)
  })

  it('sends an event as a POST body whatever the trigger listens on', () => {
    expect(triggerRequestOf('GET', { params: {}, body: '{"action":"send-event"}' }, true)).toEqual({
      ok: true,
      method: 'POST',
      body: '{"action":"send-event"}',
    })
  })
})
