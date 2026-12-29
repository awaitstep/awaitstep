import { describe, expect, it, vi } from 'vitest'
import { modelClient } from '../assistant/model/client.js'
import { ASSISTANT_PROVIDERS } from '../assistant/model/providers.js'
import type { ModelMessage } from '../assistant/model/types.js'

// Each way of talking to a model, against the bytes its service sends: an
// answer split over events, its tool calls, and the refusals people can act on.

const KEY = 'made-up-key'
const events = (list: unknown[], named = false) =>
  list
    .map(
      (e) =>
        `${named ? `event: ${(e as { type: string }).type}\n` : ''}data: ${JSON.stringify(e)}\n\n`,
    )
    .join('')

/** A body in pieces of seven bytes, so characters and events are cut anywhere. */
function inPieces(text: string): Response {
  const bytes = new TextEncoder().encode(text)
  let at = 0
  const body = new ReadableStream<Uint8Array>({
    pull(controller) {
      if (at >= bytes.length) return controller.close()
      controller.enqueue(bytes.slice(at, (at += 7)))
    },
  })
  return new Response(body, { headers: { 'content-type': 'text/event-stream' } })
}

const CALLED = {
  anthropic: events(
    [
      {
        type: 'message_start',
        message: {
          id: 'm',
          type: 'message',
          role: 'assistant',
          model: 'x',
          content: [],
          stop_reason: null,
          usage: { input_tokens: 1, output_tokens: 1 },
        },
      },
      {
        type: 'content_block_start',
        index: 0,
        content_block: { type: 'thinking', thinking: '', signature: '' },
      },
      {
        type: 'content_block_delta',
        index: 0,
        delta: { type: 'signature_delta', signature: 'sig' },
      },
      { type: 'content_block_stop', index: 0 },
      { type: 'content_block_start', index: 1, content_block: { type: 'text', text: '' } },
      { type: 'content_block_delta', index: 1, delta: { type: 'text_delta', text: 'Één ' } },
      { type: 'content_block_delta', index: 1, delta: { type: 'text_delta', text: 'moment' } },
      { type: 'content_block_stop', index: 1 },
      {
        type: 'content_block_start',
        index: 2,
        content_block: { type: 'tool_use', id: 'c1', name: 'list', input: {} },
      },
      {
        type: 'content_block_delta',
        index: 2,
        delta: { type: 'input_json_delta', partial_json: '{"a"' },
      },
      {
        type: 'content_block_delta',
        index: 2,
        delta: { type: 'input_json_delta', partial_json: ':1}' },
      },
      { type: 'content_block_stop', index: 2 },
      { type: 'message_delta', delta: { stop_reason: 'tool_use' }, usage: { output_tokens: 9 } },
      { type: 'message_stop' },
    ],
    true,
  ),
  openai: events([
    { type: 'response.output_item.done', item: { type: 'reasoning', encrypted_content: 'sig' } },
    { type: 'response.output_text.delta', delta: 'Één ' },
    { type: 'response.output_text.delta', delta: 'moment' },
    {
      type: 'response.output_item.done',
      item: { type: 'message', content: [{ type: 'output_text', text: 'Één moment' }] },
    },
    {
      type: 'response.output_item.done',
      item: { type: 'function_call', call_id: 'c1', name: 'list', arguments: '{"a":1}' },
    },
    { type: 'response.completed', response: {} },
  ]),
  gemini: `${events([
    { choices: [{ delta: { content: 'Één ' } }] },
    { choices: [{ delta: { content: 'moment' } }] },
    {
      choices: [
        {
          delta: {
            tool_calls: [
              {
                index: 0,
                id: 'c1',
                extra_content: { google: { thought_signature: 'sig' } },
                function: { name: 'list', arguments: '{"a"' },
              },
            ],
          },
        },
      ],
    },
    { choices: [{ delta: { tool_calls: [{ index: 0, function: { arguments: ':1}' } }] } }] },
    { choices: [{ delta: {}, finish_reason: 'tool_calls' }] },
  ])}data: [DONE]\n\n`,
}

const provider = (id: string) => ASSISTANT_PROVIDERS.find((p) => p.id === id)!

async function ask(id: string, answer: () => Response, messages?: ModelMessage[]) {
  const fetch = vi.fn<typeof globalThis.fetch>(async () => answer())
  let heard = ''
  const p = provider(id)
  const target = { provider: p, address: p.address!, model: 'm', key: KEY, revision: 'r' }
  const result = await modelClient(
    {
      target,
      system: 'S',
      tools: [{ name: 'list', description: 'd', input: { type: 'object' } }],
      messages: messages ?? [{ role: 'user', text: 'Hi' }],
      signal: new AbortController().signal,
      onText: (text) => (heard += text),
    },
    fetch,
  )
  const [url, init] = fetch.mock.calls.at(-1)!
  return { ...result, heard, url: String(url), init: init!, body: JSON.parse(String(init!.body)) }
}

it('sends Claude no thought about a conversation that changed, and never blank text', async () => {
  const native = [
    { type: 'thinking', thinking: '', signature: 'sig' },
    { type: 'text', text: ' ' },
    { type: 'text', text: 'Hello' },
  ]
  const kept = async (edited: boolean) => {
    const { body } = await ask('anthropic', () => inPieces(CALLED.anthropic), [
      { role: 'user', text: 'Hi' },
      { role: 'assistant', parts: [], native, edited },
      { role: 'user', text: 'And?' },
    ])
    return body.messages[1].content.map((block: { type: string }) => block.type)
  }
  expect(await kept(false)).toEqual(['thinking', 'text'])
  expect(await kept(true)).toEqual(['text'])
})

describe.each(['anthropic', 'openai', 'gemini'] as const)('%s', (id) => {
  it('reads text and tool calls as they stream, and sends them back as they came', async () => {
    const first = await ask(id, () => inPieces(CALLED[id]))
    expect(first).toMatchObject({
      heard: 'Één moment',
      stop: 'calls',
      parts: [
        { type: 'text', text: 'Één moment' },
        { type: 'call', id: 'c1', name: 'list', input: { a: 1 } },
      ],
    })
    expect(first.url.startsWith(provider(id).address!)).toBe(true)
    // A redirect would take the key along.
    expect(first.init.redirect).toBe('manual')

    const second = await ask(id, () => inPieces(CALLED[id]), [
      { role: 'user', text: 'Hi' },
      { role: 'assistant', parts: first.parts, native: first.native },
      { role: 'tools', answers: [{ id: 'c1', name: 'list', text: 'none', isError: false }] },
    ])
    // What the provider signed goes back untouched.
    expect(JSON.stringify(second.body)).toContain('"sig"')
    expect(JSON.stringify(second.body)).toContain('none')
  })

  it.each([
    [401, 'authentication_error', 'no', 'key'],
    [402, 'billing_error', 'no', 'credit'],
    [404, 'not_found_error', 'no', 'model'],
    [429, 'rate_limit_error', 'no', 'busy'],
    [529, 'overloaded_error', 'no', 'busy'],
    [400, 'invalid_request_error', 'prompt is too long: 9 tokens', 'too-long'],
    [400, 'invalid_request_error', 'Your credit balance is too low', 'credit'],
    [400, 'invalid_request_error', 'Please pass a valid API key', 'key'],
  ])('says why it was refused: %i %s "%s" is %s', async (status, type, message, problem) => {
    const refusal = () =>
      Response.json(
        { type: 'error', error: { type, message } },
        { status, headers: { 'retry-after-ms': '1' } },
      )
    await expect(ask(id, refusal)).rejects.toMatchObject({ problem })
  })

  it('tells a broken-off answer from a finished one', async () => {
    const half = CALLED[id].slice(0, CALLED[id].indexOf('moment') + 20)
    await expect(ask(id, () => inPieces(half))).rejects.toMatchObject({ problem: 'cut' })
  })
})

it.each<[string, object[]]>([
  [
    'without ids or numbers',
    [
      { function: { name: 'list', arguments: '{"n":' } },
      { function: { arguments: '"a"}' } },
      { function: { name: 'list', arguments: '{"n":"b"}' } },
    ],
  ],
  [
    'with ids and no numbers, in pieces',
    [
      { id: 'a', function: { name: 'list', arguments: '{"n":' } },
      { function: { arguments: '"a"}' } },
      { id: 'b', function: { name: 'list', arguments: '{"n"' } },
      { function: { arguments: ':"b"}' } },
    ],
  ],
  [
    'under one number',
    [
      { index: 0, id: 'a', function: { name: 'list', arguments: '{"n":"a"}' } },
      { index: 0, id: 'b', function: { name: 'list', arguments: '{"n":"b"}' } },
    ],
  ],
  [
    'numbered, taking turns, with the name repeated',
    [
      { index: 0, id: 'a', function: { name: 'list', arguments: '{"n":' } },
      { index: 1, id: 'b', function: { name: 'list', arguments: '{"n":' } },
      { index: 0, id: 'a', function: { name: 'list', arguments: '"a"}' } },
      { index: 1, function: { arguments: '"b"}' } },
    ],
  ],
])('tells two calls apart %s', async (_how, pieces) => {
  const answer = await ask('groq', () =>
    inPieces(
      events([
        ...pieces.map((piece) => ({ choices: [{ delta: { tool_calls: [piece] } }] })),
        { choices: [{ delta: {}, finish_reason: 'tool_calls' }] },
      ]),
    ),
  )
  expect(answer.parts).toMatchObject([
    { name: 'list', input: { n: 'a' } },
    { name: 'list', input: { n: 'b' } },
  ])
  expect(new Set(answer.parts.map((part) => part.type === 'call' && part.id)).size).toBe(2)
})

it('reads several calls from a service that numbers none', async () => {
  const call = (n: string) => ({ id: n, function: { name: 'list', arguments: `{"n":"${n}"}` } })
  const answer = await ask('groq', () =>
    inPieces(
      events([
        { choices: [{ delta: { tool_calls: [call('a')] } }] },
        { choices: [{ delta: { tool_calls: [call('b'), call('c')] }, finish_reason: 'stop' }] },
      ]),
    ),
  )
  expect(answer.stop).toBe('calls')
  expect(answer.parts).toMatchObject([
    { id: 'a', input: { n: 'a' } },
    { id: 'b', input: { n: 'b' } },
    { id: 'c', input: { n: 'c' } },
  ])
})

describe('a service that wants its reasoning back', () => {
  const messages: ModelMessage[] = [
    { role: 'user', text: 'Hi' },
    { role: 'assistant', parts: [{ type: 'text', text: 'Hello' }], native: null },
    { role: 'user', text: 'Again' },
  ]
  const reasoning = (body: object) =>
    (body as { messages: { role: string; reasoning_content?: string }[] }).messages
      .filter(({ role }) => role === 'assistant')
      .map((message) => message.reasoning_content)

  it('gets something for an answer whose reasoning was let go', async () => {
    const { body } = await ask('deepseek', () => inPieces(CALLED.gemini), messages)
    expect(reasoning(body)).toEqual([expect.stringMatching(/\S/)])
  })

  it('gets it on a second try when nobody knew it wants it', async () => {
    let tries = 0
    const error = { message: 'The reasoning_content in the thinking mode must be passed back' }
    const answer = () =>
      tries++ === 0 ? Response.json({ error }, { status: 400 }) : inPieces(CALLED.gemini)
    const { body } = await ask('groq', answer, messages)
    expect(tries).toBe(2)
    expect(reasoning(body)).toEqual([expect.stringMatching(/\S/)])
  })
})

describe('a service that never stops', () => {
  /** The same bytes for as long as someone reads; says how many were taken. */
  const endless = (text: string, init: ResponseInit) => {
    const bytes = new TextEncoder().encode(text)
    let taken = 0
    const body = new ReadableStream<Uint8Array>({
      pull(controller) {
        taken += bytes.length
        controller.enqueue(bytes)
      },
    })
    return { taken: () => taken, answer: () => new Response(body, init) }
  }

  it.each([
    ['one line', 'data: ' + 'x'.repeat(100_000)],
    ['many lines', ': still here\n'.repeat(10_000)],
  ])('is left after enough of %s', async (_what, text) => {
    const { answer, taken } = endless(text, {
      headers: { 'content-type': 'text/event-stream' },
    })
    await expect(ask('groq', answer)).rejects.toMatchObject({ problem: 'cut' })
    expect(taken()).toBeLessThan(20_000_000)
  })

  it('is not listened to when it refuses', async () => {
    const { answer, taken } = endless('x'.repeat(10_000), { status: 401 })
    await expect(ask('groq', answer)).rejects.toMatchObject({ problem: 'key' })
    expect(taken()).toBeLessThan(200_000)
  })
})

it('takes a connection that drops halfway for a broken-off answer', async () => {
  const half = new TextEncoder().encode(events([{ choices: [{ delta: { content: 'One mo' } }] }]))
  let sent = false
  const body = new ReadableStream<Uint8Array>({
    pull(controller) {
      if (sent) return controller.error(new TypeError('terminated'))
      sent = true
      controller.enqueue(half)
    },
  })
  const answer = () => new Response(body, { headers: { 'content-type': 'text/event-stream' } })
  await expect(ask('groq', answer)).rejects.toMatchObject({ problem: 'cut' })
})
