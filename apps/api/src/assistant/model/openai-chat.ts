import { cacheHints } from './cache.js'
import { parseInput, postForEvents, problemOf, readRefusal } from './http.js'
import { eventData } from './sse.js'
import {
  ModelError,
  type AnswerPart,
  type ModelClient,
  type ModelMessage,
  type ModelRequest,
} from './types.js'
import { chatTokens, type ChatUsage } from './usage.js'

interface ToolCall {
  id: string
  type: 'function'
  function: { name: string; arguments: string }
  /** What a provider adds and wants back as it was, such as Gemini's thought signature. */
  [extra: string]: unknown
}

interface AssistantMessage {
  role: 'assistant'
  content: string | null
  tool_calls?: ToolCall[]
  /** The model's reasoning: DeepSeek and OpenRouter want it back with the next request. */
  reasoning_content?: string
  reasoning_details?: unknown[]
}

interface ChunkDelta {
  content?: string | null
  reasoning_content?: string | null
  reasoning_details?: unknown[]
  tool_calls?: (Partial<Omit<ToolCall, 'function'>> & {
    index?: number
    function?: { name?: string; arguments?: string }
  })[]
}

interface Chunk {
  error?: unknown
  choices?: { delta?: ChunkDelta; finish_reason?: string | null }[]
  usage?: ChatUsage | null
}

/** For the reasoning of an answer that is no longer kept: one that wants it back takes no empty text. */
const REASONING_GONE = '(Not kept.)'

function withReasoning(message: object): object {
  const { role, reasoning_content: reasoning } = message as Partial<AssistantMessage>
  return role !== 'assistant' || reasoning
    ? message
    : { ...message, reasoning_content: REASONING_GONE }
}

function toMessages(message: ModelMessage): object[] {
  switch (message.role) {
    case 'user':
      return [{ role: 'user', content: message.text }]
    case 'tools':
      return message.answers.map((answer) => ({
        role: 'tool',
        tool_call_id: answer.id,
        name: answer.name,
        content: answer.text,
      }))
    case 'assistant': {
      if (message.native) return [message.native as AssistantMessage]
      const text = message.parts.flatMap((part) => (part.type === 'text' ? [part.text] : []))
      const calls = message.parts.flatMap((part) =>
        part.type === 'call'
          ? [
              {
                id: part.id,
                type: 'function',
                function: { name: part.name, arguments: JSON.stringify(part.input ?? {}) },
              },
            ]
          : [],
      )
      return [
        {
          role: 'assistant',
          content: text.join('\n\n') || null,
          ...(calls.length > 0 && { tool_calls: calls }),
        },
      ]
    }
  }
}

/** The most tool calls one answer may hold. */
const CALLS_MAX = 128
/** The most characters read to tell calls without a number or id apart. */
const LOOK_MAX = 64_000_000

type CallPiece = NonNullable<ChunkDelta['tool_calls']>[number]

/**
 * Puts the pieces of tool calls together. Not every service numbers its
 * calls, gives each an id or uses a number once: a piece then starts a call
 * when it brings an id or a name of its own, and otherwise goes on with the last.
 */
function callCollector() {
  const calls: ToolCall[] = []
  const numbered = new Map<number, ToolCall>()
  /** Characters read to see whether a call was whole. */
  let looked = 0

  function continued({ index, id, function: fn }: CallPiece): ToolCall | undefined {
    const known = id ? calls.find((call) => call.id === id) : undefined
    if (known) return known
    const last = index === undefined ? calls.at(-1) : numbered.get(index)
    if (!last || (id && last.id)) return undefined
    if (!fn?.name || !last.function.name) return last
    looked += last.function.arguments.length
    if (looked > LOOK_MAX) throw new ModelError('cut', 'its calls can’t be told apart')
    return isWhole(last) ? undefined : last
  }

  function add(piece: CallPiece): void {
    let call = continued(piece)
    if (!call) {
      call = { id: '', type: 'function', function: { name: '', arguments: '' } }
      calls.push(call)
      if (calls.length > CALLS_MAX) throw new ModelError('cut', `over ${CALLS_MAX} calls`)
    }
    const { index, function: fn, ...rest } = piece
    if (index !== undefined) numbered.set(index, call)
    for (const [name, value] of Object.entries(rest)) {
      if (value !== undefined && value !== null && value !== '') call[name] = value
    }
    call.function.name ||= fn?.name ?? ''
    call.function.arguments += fn?.arguments ?? ''
  }

  return { calls, add }
}

/** Its arguments are all there. */
function isWhole(call: ToolCall): boolean {
  try {
    JSON.parse(call.function.arguments || '{}')
    return true
  } catch {
    return false
  }
}

/**
 * Asks what the answer used too, and sends an answer back as it came: without
 * the first for a service that won't be asked, and with something for the
 * reasoning that was let go for one that wants it back.
 */
async function ask(
  request: ModelRequest,
  fetch: typeof globalThis.fetch,
): Promise<ReadableStream<Uint8Array>> {
  const { target, signal } = request
  const messages = request.messages.flatMap(toMessages)
  const body = {
    model: target.model,
    tools: request.tools.map((tool) => ({
      type: 'function',
      function: { name: tool.name, description: tool.description, parameters: tool.input },
    })),
    stream: true,
    ...cacheHints(request),
  }
  const { countsUnasked, wantsReasoning } = target.provider
  let counts = !countsUnasked
  let reasoned = wantsReasoning === true
  for (;;) {
    const sent = {
      ...body,
      messages: [
        { role: 'system', content: request.system },
        ...(reasoned ? messages.map(withReasoning) : messages),
      ],
      ...(counts && { stream_options: { include_usage: true } }),
    }
    try {
      return await postForEvents(target, '/chat/completions', sent, signal, fetch)
    } catch (error) {
      const why = error instanceof ModelError && error.problem === 'request' ? error.message : ''
      if (counts && /stream_options|include_usage/.test(why)) counts = false
      else if (!reasoned && why.includes('reasoning_content')) reasoned = true
      else throw error
    }
  }
}

/** A service that follows OpenAI's Chat Completions. */
export const openaiChatClient: ModelClient = async (request, fetch) => {
  const stream = await ask(request, fetch)
  let text = ''
  let reasoning = ''
  const details: unknown[] = []
  const { calls, add } = callCollector()
  let finish: string | null = null
  let used: ChatUsage | null = null
  for await (const data of eventData(stream)) {
    if (data === '[DONE]') break
    let chunk: Chunk
    try {
      chunk = JSON.parse(data) as Chunk
    } catch {
      throw new ModelError('cut', 'a chunk was not JSON')
    }
    if (chunk.error) {
      const refusal = readRefusal(500, data)
      const code = Number(refusal.code)
      throw new ModelError(
        problemOf({ ...refusal, ...(code >= 400 && { status: code }) }),
        refusal.message,
      )
    }
    // In a last chunk without a choice, or in each with what it is so far.
    used = chunk.usage ?? used
    const choice = chunk.choices?.[0]
    const delta = choice?.delta
    if (delta?.content) {
      text += delta.content
      request.onText(delta.content)
    }
    reasoning += delta?.reasoning_content ?? ''
    details.push(...(delta?.reasoning_details ?? []))
    for (const piece of delta?.tool_calls ?? []) add(piece)
    finish = choice?.finish_reason ?? finish
  }
  if (finish === null || finish === 'error' || finish === 'aborted') {
    throw new ModelError('cut', `finished with ${finish}`)
  }
  if (finish === 'insufficient_system_resource') throw new ModelError('busy', finish)

  for (const call of calls) call.id ||= `call${crypto.randomUUID().replace(/-/g, '').slice(0, 5)}`
  const parts: AnswerPart[] = [
    ...(text ? [{ type: 'text' as const, text }] : []),
    ...calls.map((call) => ({
      type: 'call' as const,
      id: call.id,
      name: call.function.name,
      input: parseInput(call.function.arguments),
    })),
  ]
  const native: AssistantMessage = {
    role: 'assistant',
    content: text || null,
    ...(calls.length > 0 && { tool_calls: calls }),
    ...(reasoning && { reasoning_content: reasoning }),
    ...(details.length > 0 && { reasoning_details: details }),
  }
  const usage = chatTokens(used)
  if (finish === 'length') return { parts, native, stop: 'length', usage }
  if (finish === 'content_filter') return { parts, native, stop: 'refused', usage }
  return { parts, native, stop: calls.length > 0 ? 'calls' : 'end', usage }
}
