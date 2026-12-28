import { cacheHints } from './cache.js'
import { parseInput, postForEvents, problemOf } from './http.js'
import { eventData } from './sse.js'
import { ModelError, type AnswerPart, type ModelClient, type ModelMessage } from './types.js'
import { responsesTokens, type ResponsesUsage } from './usage.js'

type Item = Record<string, unknown>

function toItems(message: ModelMessage): Item[] {
  switch (message.role) {
    case 'user':
      return [{ role: 'user', content: message.text }]
    case 'tools':
      return message.answers.map((answer) => ({
        type: 'function_call_output',
        call_id: answer.id,
        output: answer.text,
      }))
    case 'assistant':
      if (message.native) return message.native as Item[]
      return message.parts.map((part) =>
        part.type === 'text'
          ? { role: 'assistant', content: part.text }
          : {
              type: 'function_call',
              call_id: part.id,
              name: part.name,
              arguments: JSON.stringify(part.input ?? {}),
            },
      )
  }
}

function toParts(items: readonly Item[]): AnswerPart[] {
  return items.flatMap((item): AnswerPart[] => {
    if (item['type'] === 'function_call') {
      const input = parseInput(String(item['arguments'] ?? ''))
      return [{ type: 'call', id: String(item['call_id']), name: String(item['name']), input }]
    }
    if (item['type'] !== 'message') return []
    const content = (item['content'] ?? []) as { type: string; text?: string; refusal?: string }[]
    const text = content.map((part) => part.text ?? part.refusal ?? '').join('')
    return text ? [{ type: 'text', text }] : []
  })
}

interface ResponseEvent {
  type: string
  delta?: string
  item?: Item
  code?: string
  message?: string
  response?: {
    error?: { code?: string; message?: string } | null
    incomplete_details?: { reason?: string } | null
    usage?: ResponsesUsage | null
  }
}

/** A failure told inside the stream carries a code and no status. */
function failure(error: { code?: string; message?: string } | null | undefined): ModelError {
  const code = error?.code ?? ''
  const status = code === 'invalid_prompt' || code === 'context_length_exceeded' ? 400 : 500
  const message = error?.message ?? 'the response failed'
  return new ModelError(problemOf({ status, code, message }), `${code} ${message}`)
}

/**
 * OpenAI, over the Responses API: its current models take tools there only.
 * Nothing is stored with them, so the model's reasoning comes along encrypted
 * and is sent back with the next request.
 */
export const openaiResponsesClient: ModelClient = async (request, fetch) => {
  const stream = await postForEvents(
    request.target,
    '/responses',
    {
      model: request.target.model,
      instructions: request.system,
      input: request.messages.flatMap(toItems),
      tools: request.tools.map((tool) => ({
        type: 'function',
        name: tool.name,
        description: tool.description,
        parameters: tool.input,
        // Strict asks for every property to be required; most of ours are optional.
        strict: false,
      })),
      store: false,
      include: ['reasoning.encrypted_content'],
      stream: true,
      ...cacheHints(request),
    },
    request.signal,
    fetch,
  )
  const items: Item[] = []
  for await (const data of eventData(stream)) {
    let event: ResponseEvent
    try {
      event = JSON.parse(data) as ResponseEvent
    } catch {
      throw new ModelError('cut', 'an event was not JSON')
    }
    switch (event.type) {
      case 'response.output_text.delta':
      case 'response.refusal.delta':
        request.onText(event.delta ?? '')
        break
      case 'response.output_item.done':
        if (event.item) items.push(event.item)
        break
      case 'error':
        throw failure(event)
      case 'response.failed':
        throw failure(event.response?.error)
      case 'response.incomplete':
      case 'response.completed': {
        const parts = toParts(items)
        const usage = responsesTokens(event.response?.usage)
        const why = event.response?.incomplete_details?.reason
        if (why) {
          const stop = why === 'content_filter' ? 'refused' : 'length'
          return { parts, native: items, stop, usage }
        }
        const calls = parts.some((part) => part.type === 'call')
        return { parts, native: items, stop: calls ? 'calls' : 'end', usage }
      }
    }
  }
  throw new ModelError('cut', 'the stream ended before the response did')
}
