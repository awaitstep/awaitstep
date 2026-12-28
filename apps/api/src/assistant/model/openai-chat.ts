import { parseInput, postForEvents, problemOf, readRefusal } from './http.js'
import { eventData } from './sse.js'
import { ModelError, type AnswerPart, type ModelClient, type ModelMessage } from './types.js'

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

/** Adds a chunk's piece of a tool call to the one it continues. */
function addCall(calls: ToolCall[], piece: NonNullable<ChunkDelta['tool_calls']>[number]): void {
  const { index, function: fn, ...rest } = piece
  // Some services number no calls, or send a whole one at once under a new id.
  const at = index ?? (piece.id && calls.some((c) => c.id !== piece.id) ? calls.length : 0)
  let call = calls[at]
  if (!call || (piece.id && call.id && call.id !== piece.id && fn?.name)) {
    call = { id: '', type: 'function', function: { name: '', arguments: '' } }
    calls.push(call)
  }
  for (const [name, value] of Object.entries(rest)) {
    if (value !== undefined && value !== null && value !== '') call[name] = value
  }
  call.function.name += fn?.name ?? ''
  call.function.arguments += fn?.arguments ?? ''
}

/** A service that follows OpenAI's Chat Completions. */
export const openaiChatClient: ModelClient = async (request, fetch) => {
  const stream = await postForEvents(
    request.target,
    '/chat/completions',
    {
      model: request.target.model,
      messages: [
        { role: 'system', content: request.system },
        ...request.messages.flatMap(toMessages),
      ],
      tools: request.tools.map((tool) => ({
        type: 'function',
        function: { name: tool.name, description: tool.description, parameters: tool.input },
      })),
      stream: true,
    },
    request.signal,
    fetch,
  )
  let text = ''
  let reasoning = ''
  const details: unknown[] = []
  const calls: ToolCall[] = []
  let finish: string | null = null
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
    const choice = chunk.choices?.[0]
    const delta = choice?.delta
    if (delta?.content) {
      text += delta.content
      request.onText(delta.content)
    }
    reasoning += delta?.reasoning_content ?? ''
    details.push(...(delta?.reasoning_details ?? []))
    for (const piece of delta?.tool_calls ?? []) addCall(calls, piece)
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
  if (finish === 'length') return { parts, native, stop: 'length' }
  if (finish === 'content_filter') return { parts, native, stop: 'refused' }
  return { parts, native, stop: calls.length > 0 ? 'calls' : 'end' }
}
