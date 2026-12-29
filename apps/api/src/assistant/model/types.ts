import type { AssistantTokens } from '@awaitstep/db'
import type { AssistantProvider } from './providers.js'

/** What a request goes to: the provider, its address, the model and the key. */
export interface ModelTarget {
  provider: AssistantProvider
  /** The provider's own address, or the one typed for a provider without one. */
  address: string
  model: string
  key: string | null
  /** Names this setup: an answer in a provider's own form is only sent back to the same one. */
  revision: string
}

export interface ModelTool {
  name: string
  description: string
  /** JSON Schema of an object. */
  input: Record<string, unknown>
}

export type AnswerPart =
  | { type: 'text'; text: string }
  /** `input` is what the model wrote, not yet checked; null when it is not JSON. */
  | { type: 'call'; id: string; name: string; input: unknown }

export interface ToolAnswer {
  id: string
  name: string
  text: string
  isError: boolean
}

export type ModelMessage =
  | { role: 'user'; text: string }
  /** `native`: the same answer as the provider wrote it, sent back as it came when there. */
  | {
      role: 'assistant'
      parts: AnswerPart[]
      native?: unknown
      /** Something before it is not as it was when this was written. */
      edited?: boolean
    }
  | { role: 'tools'; answers: ToolAnswer[] }

export interface ModelRequest {
  target: ModelTarget
  system: string
  tools: readonly ModelTool[]
  messages: readonly ModelMessage[]
  /** Names the conversation, the same for each of its requests: a provider keeps its start ready under it. */
  conversation?: string
  signal: AbortSignal
  /** The answer's text as it is written. */
  onText(text: string): void
}

export interface ModelAnswer {
  parts: AnswerPart[]
  native: unknown
  /** `calls`: it waits for its tool calls' answers. */
  stop: 'end' | 'calls' | 'length' | 'refused'
  /** What it used; left out or null when the provider doesn't say. */
  usage?: AssistantTokens | null
}

/** Sends one request to a model and reads its answer as it is written. */
export type ModelClient = (
  request: ModelRequest,
  fetch: typeof globalThis.fetch,
) => Promise<ModelAnswer>

/**
 * Why a model did not answer, as a code the page has words for:
 * `key` it was refused; `credit` none left; `model` there is no such one;
 * `no-tools` it takes none; `too-long` the conversation is; `busy` it is down,
 * too busy or can't be reached; `cut` it broke off; `request` it refused what
 * we sent.
 */
export type ModelProblem =
  'key' | 'credit' | 'model' | 'no-tools' | 'too-long' | 'busy' | 'cut' | 'request'

export class ModelError extends Error {
  constructor(
    readonly problem: ModelProblem,
    /** For the log: what the provider said, never shown to a person. */
    detail: string,
    options?: ErrorOptions,
  ) {
    super(`${problem}: ${detail.slice(0, 500)}`, options)
    this.name = 'ModelError'
  }
}
