import Anthropic from '@anthropic-ai/sdk'
import { problemOf } from './http.js'
import { messagesTokens } from './usage.js'
import {
  ModelError,
  type AnswerPart,
  type ModelAnswer,
  type ModelClient,
  type ModelMessage,
} from './types.js'

/** The most one answer may hold: a large graph is written whole. */
const MAX_TOKENS = 32_000

function toMessages(messages: readonly ModelMessage[]): Anthropic.MessageParam[] {
  return messages.map((message): Anthropic.MessageParam => {
    switch (message.role) {
      case 'user':
        return { role: 'user', content: message.text }
      case 'tools':
        return {
          role: 'user',
          content: message.answers.map((answer) => ({
            type: 'tool_result',
            tool_use_id: answer.id,
            content: answer.text,
            is_error: answer.isError,
          })),
        }
      case 'assistant':
        return {
          role: 'assistant',
          content: message.native
            ? (message.native as Anthropic.ContentBlockParam[]).filter(
                (block) =>
                  // Text of only white space is refused, and so is a thought about a conversation
                  // that is no longer as it was.
                  !(block.type === 'text' && block.text.trim() === '') &&
                  !(message.edited && block.type.endsWith('thinking')),
              )
            : message.parts.map((part) =>
                part.type === 'text'
                  ? { type: 'text', text: part.text }
                  : { type: 'tool_use', id: part.id, name: part.name, input: part.input ?? {} },
              ),
        }
    }
  })
}

const STOPS: Partial<Record<Anthropic.StopReason, ModelAnswer['stop']>> = {
  tool_use: 'calls',
  max_tokens: 'length',
  refusal: 'refused',
}

/** Claude, over the Messages API. */
export const anthropicClient: ModelClient = async (request, fetch) => {
  const { target } = request
  const client = new Anthropic({
    apiKey: target.key,
    authToken: null,
    baseURL: target.address,
    fetch,
    fetchOptions: { redirect: 'manual' },
    maxRetries: 1,
  })
  let begun = false
  try {
    const stream = client.messages.stream(
      {
        model: target.model,
        max_tokens: MAX_TOKENS,
        cache_control: { type: 'ephemeral' },
        system: request.system,
        tools: request.tools.map((tool) => ({
          name: tool.name,
          description: tool.description,
          input_schema: tool.input as Anthropic.Tool.InputSchema,
          eager_input_streaming: true,
        })),
        messages: toMessages(request.messages),
      },
      { signal: request.signal },
    )
    stream.on('text', (text) => {
      begun = true
      request.onText(text)
    })
    const message = await stream.finalMessage()
    if (message.stop_reason === 'model_context_window_exceeded') {
      throw new ModelError('too-long', 'the context window is full')
    }
    return {
      parts: message.content.flatMap((block): AnswerPart[] => {
        if (block.type === 'text') return [{ type: 'text', text: block.text }]
        if (block.type !== 'tool_use') return []
        return [{ type: 'call', id: block.id, name: block.name, input: block.input }]
      }),
      native: message.content,
      stop: STOPS[message.stop_reason ?? 'end_turn'] ?? 'end',
      usage: messagesTokens(message.usage),
    }
  } catch (error) {
    if (error instanceof ModelError || request.signal.aborted) throw error
    const words = error instanceof Error ? error.message : String(error)
    if (error instanceof Anthropic.APIError && typeof error.status === 'number') {
      const code = error.type ?? undefined
      const refusal = { status: error.status, ...(code && { code }), message: words }
      throw new ModelError(problemOf(refusal), words)
    }
    throw new ModelError(begun ? 'cut' : 'busy', words)
  }
}
