import type { AssistantTokens } from '@awaitstep/db'

/** What an answer over Chat Completions says it used. The last part is what single services add. */
export interface ChatUsage {
  prompt_tokens?: number | null
  completion_tokens?: number | null
  total_tokens?: number | null
  prompt_tokens_details?: {
    cached_tokens?: number | null
    cache_write_tokens?: number | null
  } | null
  /** DeepSeek's. */
  prompt_cache_hit_tokens?: number | null
}

/** The same over OpenAI's Responses. */
export interface ResponsesUsage {
  input_tokens?: number | null
  output_tokens?: number | null
  input_tokens_details?: { cached_tokens?: number | null } | null
}

/** The same over Claude's Messages, where `input_tokens` is only what the cache had no part in. */
export interface MessagesUsage {
  input_tokens: number
  output_tokens: number
  cache_read_input_tokens?: number | null
  cache_creation_input_tokens?: number | null
}

/** Null for anything but a count: what a service of someone's own sends is not to be trusted. */
function count(value: unknown): number | null {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : null
}

export function chatTokens(usage: ChatUsage | null | undefined): AssistantTokens | null {
  const input = count(usage?.prompt_tokens)
  const written = count(usage?.completion_tokens)
  if (input === null || written === null) return null
  // Gemini counts the model's reasoning only in the total.
  const output = Math.max(written, (count(usage?.total_tokens) ?? 0) - input)
  const details = usage?.prompt_tokens_details
  return {
    input,
    cached: count(details?.cached_tokens) ?? count(usage?.prompt_cache_hit_tokens),
    cacheWrites: count(details?.cache_write_tokens),
    output,
  }
}

export function responsesTokens(usage: ResponsesUsage | null | undefined): AssistantTokens | null {
  const input = count(usage?.input_tokens)
  const output = count(usage?.output_tokens)
  if (input === null || output === null) return null
  return {
    input,
    cached: count(usage?.input_tokens_details?.cached_tokens),
    cacheWrites: null,
    output,
  }
}

export function messagesTokens(usage: MessagesUsage): AssistantTokens {
  const cached = usage.cache_read_input_tokens ?? 0
  const cacheWrites = usage.cache_creation_input_tokens ?? 0
  return {
    input: usage.input_tokens + cached + cacheWrites,
    cached,
    cacheWrites,
    output: usage.output_tokens,
  }
}
