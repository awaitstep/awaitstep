import { afterEach, describe, expect, it, vi } from 'vitest'
import { openNodeSocket } from '../entry/node-socket.js'
import { FakeSocket } from './fixtures/fake-socket.js'

const made: { socket: FakeSocket; url: string; options: unknown }[] = []

function stubWebSocket() {
  made.length = 0
  vi.stubGlobal(
    'WebSocket',
    class extends FakeSocket {
      constructor(url: string, options: unknown) {
        super()
        made.push({ socket: this, url, options })
      }
    },
  )
}

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('openNodeSocket', () => {
  const headers = { Authorization: 'Bearer tok' }

  it('opens the address with the headers and resolves once the socket is open', async () => {
    stubWebSocket()
    const opening = openNodeSocket('wss://example.test/x', {
      headers,
      signal: new AbortController().signal,
    })
    expect(made[0]).toMatchObject({ url: 'wss://example.test/x', options: { headers } })
    made[0]!.socket.emit('open')
    await expect(opening).resolves.toBe(made[0]!.socket)
  })

  it.each(['error', 'close'] as const)(
    'rejects when the socket %ss before opening',
    async (type) => {
      stubWebSocket()
      const opening = openNodeSocket('wss://example.test/x', {
        headers,
        signal: new AbortController().signal,
      })
      made[0]!.socket.emit(type)
      await expect(opening).rejects.toThrow('refused')
    },
  )

  it('closes the socket and rejects when aborted while opening', async () => {
    stubWebSocket()
    const abort = new AbortController()
    const opening = openNodeSocket('wss://example.test/x', { headers, signal: abort.signal })
    abort.abort()
    await expect(opening).rejects.toThrow('aborted')
    expect(made[0]!.socket.closedWith).toBeDefined()
  })

  it('does not repeat the runtime’s words when the socket cannot be made: they quote the token', async () => {
    vi.stubGlobal(
      'WebSocket',
      class {
        constructor(_url: string, options: { headers: Record<string, string> }) {
          throw new TypeError(`"${options.headers['Authorization']}" is an invalid header value.`)
        }
      },
    )
    const opening = openNodeSocket('wss://example.test/x', {
      headers: { Authorization: 'Bearer secret-token\nx' },
      signal: new AbortController().signal,
    })
    const error = await opening.catch((caught: Error) => caught)
    expect((error as Error).message).toBe('The socket could not be opened')
  })

  it('makes no socket when already aborted', async () => {
    stubWebSocket()
    const abort = new AbortController()
    abort.abort()
    await expect(
      openNodeSocket('wss://example.test/x', { headers, signal: abort.signal }),
    ).rejects.toThrow('aborted')
    expect(made).toEqual([])
  })
})
