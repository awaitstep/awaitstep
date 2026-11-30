import { afterEach, describe, expect, it, vi } from 'vitest'
import type { RunChange, SocketOpener } from '@awaitstep/codegen'
import { CloudflareWorkflowsAdapter } from '../adapter.js'
import { sanitizedWorkflowName } from '../naming.js'
import {
  MAX_PARSED_EVENT_CHARS,
  runChangeOf,
  subscribeUrl,
  watchInstance,
  WATCH_OPEN_TIMEOUT_MS,
} from '../run-watch.js'
import { FakeSocket, openerFor } from './fixtures/fake-socket.js'

const base = { accountId: 'acc1', apiToken: 'tok', workflowName: 'my-flow', instanceId: 'i-1' }

/** Lets the watcher reach its next wait. */
const settle = () => new Promise((resolve) => setImmediate(resolve))

async function collect(changes: AsyncIterable<RunChange>, into: RunChange[]): Promise<'ended'> {
  for await (const change of changes) into.push(change)
  return 'ended'
}

afterEach(() => {
  vi.useRealTimers()
})

describe('subscribeUrl', () => {
  it('addresses the instance on the account', () => {
    expect(subscribeUrl('acc1', 'my-flow', 'i-1')).toBe(
      'wss://api.cloudflare.com/client/v4/accounts/acc1/workflows/my-flow/instances/i-1/subscribe',
    )
  })

  it.each([
    ['accountId', ['a/b', 'w', 'i']],
    ['workflowName', ['a', 'w?x=1', 'i']],
    ['instanceId', ['a', 'w', '../other']],
  ] as const)('refuses a %s that is not a plain path segment', (name, [account, flow, id]) => {
    expect(() => subscribeUrl(account, flow, id)).toThrow(`Invalid ${name}`)
  })
})

describe('runChangeOf', () => {
  it.each([
    ['step_completed', false],
    ['sleep_started', false],
    ['workflow_running', false],
    ['workflow_completed', true],
    ['workflow_errored', true],
    ['workflow_terminated', true],
  ])('reads a %s event (ended: %s)', (type, ended) => {
    expect(runChangeOf(JSON.stringify({ eventId: 7, type }))).toEqual({ eventId: 7, ended })
  })

  it.each([['not json'], ['null'], ['{"type":"step_completed"}'], ['{"eventId":"7","type":"x"}']])(
    'ignores a message that is not an instance event: %s',
    (data) => {
      expect(runChangeOf(data)).toBeNull()
    },
  )

  it('counts a message too long to parse as a change, without reading it', () => {
    const long = JSON.stringify({
      eventId: 9,
      type: 'workflow_completed',
      output: 'x'.repeat(MAX_PARSED_EVENT_CHARS),
    })
    expect(runChangeOf(long)).toEqual({ eventId: 0, ended: false })
  })

  it('ignores a binary message', () => {
    expect(runChangeOf(new ArrayBuffer(4))).toBeNull()
  })
})

describe('watchInstance', () => {
  it('opens the instance socket with the token and yields a change per event', async () => {
    const socket = new FakeSocket()
    const { opener, calls } = openerFor(socket)
    const seen: RunChange[] = []
    const done = collect(
      watchInstance({ ...base, signal: new AbortController().signal, openSocket: opener }),
      seen,
    )
    await settle()
    expect(calls).toHaveLength(1)
    expect(calls[0]!.url).toBe(subscribeUrl('acc1', 'my-flow', 'i-1'))
    expect(calls[0]!.headers).toEqual({ Authorization: 'Bearer tok' })

    socket.event(1, 'workflow_running')
    socket.event(2, 'step_completed')
    await settle()
    expect(seen).toEqual([
      { eventId: 1, ended: false },
      { eventId: 2, ended: false },
    ])

    socket.event(3, 'workflow_completed')
    // Nothing after the ending event is read: the socket is closed by us.
    socket.event(4, 'step_completed')
    await expect(done).resolves.toBe('ended')
    expect(seen.at(-1)).toEqual({ eventId: 3, ended: true })
    expect(socket.closedWith).toBe(1000)
  })

  it('ends and closes the socket when aborted while waiting', async () => {
    const socket = new FakeSocket()
    const abort = new AbortController()
    const seen: RunChange[] = []
    const done = collect(
      watchInstance({ ...base, signal: abort.signal, openSocket: openerFor(socket).opener }),
      seen,
    )
    await settle()
    abort.abort()
    await expect(done).resolves.toBe('ended')
    expect(seen).toEqual([])
    expect(socket.closedWith).toBe(1000)
  })

  it('ends without an error when Cloudflare closes the socket before the run ended', async () => {
    const socket = new FakeSocket()
    const seen: RunChange[] = []
    const done = collect(
      watchInstance({
        ...base,
        signal: new AbortController().signal,
        openSocket: openerFor(socket).opener,
      }),
      seen,
    )
    await settle()
    socket.event(1, 'step_started')
    socket.emit('close')
    await expect(done).resolves.toBe('ended')
    // What arrived before the close is still handed over.
    expect(seen).toEqual([{ eventId: 1, ended: false }])
  })

  it('throws when the socket errors', async () => {
    const socket = new FakeSocket()
    const done = collect(
      watchInstance({
        ...base,
        signal: new AbortController().signal,
        openSocket: openerFor(socket).opener,
      }),
      [],
    )
    await settle()
    socket.emit('error')
    await expect(done).rejects.toThrow('socket failed')
    expect(socket.closedWith).toBe(1000)
  })

  it('throws what the opener throws when the socket is refused', async () => {
    const refused: SocketOpener = () => Promise.reject(new Error('Unexpected response 403'))
    await expect(
      collect(
        watchInstance({ ...base, signal: new AbortController().signal, openSocket: refused }),
        [],
      ),
    ).rejects.toThrow('403')
  })

  it('gives up on a socket that does not open in time, and closes it if it opens later', async () => {
    vi.useFakeTimers()
    const socket = new FakeSocket()
    let deliver: (s: FakeSocket) => void = () => {}
    let openerSignal: AbortSignal | undefined
    const slow: SocketOpener = (_url, init) => {
      openerSignal = init.signal
      return new Promise((resolve) => {
        deliver = resolve
      })
    }
    const done = collect(
      watchInstance({ ...base, signal: new AbortController().signal, openSocket: slow }),
      [],
    )
    const failed = expect(done).rejects.toThrow('did not open in time')
    await vi.advanceTimersByTimeAsync(WATCH_OPEN_TIMEOUT_MS)
    await failed
    expect(openerSignal?.aborted).toBe(true)

    deliver(socket)
    await vi.advanceTimersByTimeAsync(0)
    expect(socket.closedWith).toBe(1000)
  })

  /** An opener that never opens and, like the Node one, rejects the moment its signal aborts. */
  const rejectsOnAbort: SocketOpener = (_url, init) =>
    new Promise((_resolve, reject) => {
      init.signal.addEventListener('abort', () => reject(new Error('aborted')))
    })

  it('says the socket did not open in time even when the opener rejects on abort', async () => {
    vi.useFakeTimers()
    const done = collect(
      watchInstance({ ...base, signal: new AbortController().signal, openSocket: rejectsOnAbort }),
      [],
    )
    const failed = expect(done).rejects.toThrow('did not open in time')
    await vi.advanceTimersByTimeAsync(WATCH_OPEN_TIMEOUT_MS)
    await failed
  })

  it('ends without an error when aborted while the socket is still opening', async () => {
    const abort = new AbortController()
    const done = collect(
      watchInstance({ ...base, signal: abort.signal, openSocket: rejectsOnAbort }),
      [],
    )
    await settle()
    abort.abort()
    await expect(done).resolves.toBe('ended')
  })

  it('opens nothing when already aborted', async () => {
    const { opener, calls } = openerFor(new FakeSocket())
    const abort = new AbortController()
    abort.abort()
    await collect(watchInstance({ ...base, signal: abort.signal, openSocket: opener }), [])
    expect(calls).toEqual([])
  })
})

describe('CloudflareWorkflowsAdapter.watchRun', () => {
  const adapter = new CloudflareWorkflowsAdapter()
  const credentials = { accountId: 'acc1', apiToken: 'tok' }

  it('watches the Workflow by the name it was deployed under', async () => {
    const socket = new FakeSocket()
    const { opener, calls } = openerFor(socket)
    const abort = new AbortController()
    const done = collect(
      adapter.watchRun(
        'i-1',
        { provider: 'cloudflare', credentials, options: { workflowName: 'Lead enrichment' } },
        { signal: abort.signal, openSocket: opener },
      ),
      [],
    )
    await settle()
    expect(calls[0]!.url).toContain(
      `/workflows/${sanitizedWorkflowName('Lead enrichment')}/instances/i-1/subscribe`,
    )
    abort.abort()
    await done
  })

  it('refuses a function, which has no instance', () => {
    expect(() =>
      adapter.watchRun(
        'i-1',
        { provider: 'cloudflare', credentials, options: { kind: 'script', workflowName: 'f' } },
        { signal: new AbortController().signal, openSocket: openerFor(new FakeSocket()).opener },
      ),
    ).toThrow('Scripts have no instance lifecycle')
  })
})
