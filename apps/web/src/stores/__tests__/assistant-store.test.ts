// @vitest-environment jsdom

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { chatKey, useAssistantStore } from '../assistant-store'

const PLACE = { org: 'acme', project: 'core', workspace: 'sales' }
const NEW = chatKey(null, PLACE, 'wf-1')

/** The server's side of a message: events written one at a time, then the end. */
function answerStream() {
  let controller!: ReadableStreamDefaultController<Uint8Array>
  const body = new ReadableStream<Uint8Array>({ start: (c) => void (controller = c) })
  const encode = new TextEncoder()
  return {
    response: new Response(body, { headers: { 'Content-Type': 'text/event-stream' } }),
    event: (name: string, data: unknown) =>
      controller.enqueue(encode.encode(`event: ${name}\ndata: ${JSON.stringify(data)}\n\n`)),
    close: () => controller.close(),
    cut: () => controller.error(new Error('connection lost')),
  }
}

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  })

let messages: () => Promise<Response>
let requests: string[]

const live = (key: string) => useAssistantStore.getState().answers[key]
const send = (input = {}, onTaken?: (chatId: string) => void) =>
  useAssistantStore
    .getState()
    .send({ place: PLACE, chatId: null, text: 'Remind me', workflowId: 'wf-1', ...input }, onTaken)

beforeEach(() => {
  requests = []
  useAssistantStore.setState({ answers: {}, refused: {} })
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string) => {
      requests.push(String(url))
      return String(url).includes('/assistant/messages') ? messages() : json({ turns: [] })
    }),
  )
})

afterEach(() => vi.unstubAllGlobals())

describe('an answer being written', () => {
  it('holds every workflow it touches until it has ended, and only then lets go', async () => {
    const stream = answerStream()
    messages = async () => stream.response
    const taken = vi.fn()
    const sent = send({}, taken)
    expect(live(NEW)?.workflowIds).toEqual(['wf-1'])
    stream.event('begun', { chatId: 'c1', turnId: 't1' })
    stream.event('workflow', { id: 'wf-2' })
    stream.event('text', { text: 'Half' })
    await vi.waitFor(() => expect(live('c1')?.written).toBe('Half'))
    expect(taken).toHaveBeenCalledWith('c1')
    expect(live(NEW)).toBeUndefined()
    expect(live('c1')?.workflowIds).toEqual(['wf-1', 'wf-2'])
    stream.close()
    expect(await sent).toBe('taken')
    expect(live('c1')).toBeUndefined()
  })

  it.each(['close', 'cut'] as const)(
    'reads the chat again when the stream ends (%s)',
    async (end) => {
      const stream = answerStream()
      messages = async () => stream.response
      const sent = send()
      stream.event('begun', { chatId: 'c1', turnId: 't1' })
      await vi.waitFor(() => expect(live('c1')).toBeDefined())
      stream[end]()
      expect(await sent).toBe('taken')
      expect(requests.some((url) => url.includes('/assistant/chats/c1'))).toBe(true)
      expect(useAssistantStore.getState().refused).toEqual({})
    },
  )

  it('takes one message at a time in a chat', async () => {
    const stream = answerStream()
    messages = async () => stream.response
    const first = send()
    expect(await send({ text: 'Another' })).toBe('held')
    expect(requests).toHaveLength(1)
    stream.close()
    await first
  })
})

describe('a message that is not taken', () => {
  it.each([
    [
      'a refusal',
      async () => json({ problem: 'no-model', error: 'No model yet' }, 409),
      'no-model',
    ],
    ['no connection', () => Promise.reject(new TypeError('Failed to fetch')), 'other'],
  ])('is kept, word for word, after %s', async (_name, answer, problem) => {
    messages = answer
    expect(await send()).toBe('refused')
    expect(useAssistantStore.getState().refused[NEW]).toMatchObject({
      problem,
      input: { text: 'Remind me', workflowId: 'wf-1' },
    })
    expect(live(NEW)).toBeUndefined()
    // Beside another workflow it is not there to be sent for that one.
    expect(useAssistantStore.getState().refused[chatKey(null, PLACE, 'wf-2')]).toBeUndefined()
  })

  it('is kept when it is stopped before the server took it', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(
        (_url: string, init: RequestInit) =>
          new Promise((_resolve, reject) => {
            init.signal!.addEventListener('abort', () => reject(new Error('aborted')))
          }),
      ),
    )
    const sent = send()
    useAssistantStore.getState().stop(NEW)
    expect(await sent).toBe('refused')
    expect(useAssistantStore.getState().refused[NEW]).toMatchObject({
      problem: 'other',
      input: { text: 'Remind me' },
    })
  })

  it('goes along to another place picked for it, and is sent there', async () => {
    messages = async () => json({ error: 'No' }, 400)
    const other = { ...PLACE, project: 'elsewhere', workspace: 'ops' }
    await send({ workflowId: undefined })
    useAssistantStore.getState().rehome(PLACE, other)
    const { refused } = useAssistantStore.getState()
    expect(Object.keys(refused)).toEqual([chatKey(null, other)])
    expect(refused[chatKey(null, other)]?.input).toMatchObject({ text: 'Remind me', place: other })
  })
})
