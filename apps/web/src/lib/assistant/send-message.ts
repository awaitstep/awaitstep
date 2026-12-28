import type { AssistantEvents, AssistantNote } from '@awaitstep/ir'
import type { ModelPick } from '../../stores/model-pick-store'
import { API_BASE } from '../api-path'
import { readSseStream } from '../sse-stream'
import type { WorkspaceSlugs } from '../dashboard-paths'

export interface MessageInput {
  /** The workspace it is asked in. */
  place: WorkspaceSlugs
  /** Null starts a chat. */
  chatId: string | null
  /** The chat a new one takes the place of. */
  replaces?: string
  text: string
  note?: AssistantNote
  /** The workflow the person has open. */
  workflowId?: string
}

/** Why a message was not taken. */
export interface Refusal {
  problem: 'off' | 'provider-off' | 'no-model' | 'key' | 'other'
  providerName?: string
  /** The server's own words, or none. */
  message?: string
}

export class MessageRefused extends Error {
  constructor(readonly refusal: Refusal) {
    super(refusal.message ?? refusal.problem)
    this.name = 'MessageRefused'
  }
}

type Listener = {
  [E in keyof AssistantEvents]?: (data: AssistantEvents[E]) => void
}

const PROBLEMS = new Set<unknown>(['off', 'provider-off', 'no-model', 'key'])

async function refusalOf(response: Response): Promise<Refusal> {
  const body = (await response.json().catch(() => null)) as Record<string, unknown> | null
  const { problem, providerName, error } = body ?? {}
  return {
    problem: PROBLEMS.has(problem) ? (problem as Refusal['problem']) : 'other',
    ...(typeof providerName === 'string' && { providerName }),
    ...(typeof error === 'string' && response.status < 500 && { message: error }),
  }
}

/**
 * Sends a message and hands on what the Assistant streams back, until it has
 * ended. A connection lost on the way just returns: the chat says how it ended.
 */
export async function sendMessage(
  { place, chatId, replaces, text, note, workflowId }: MessageInput,
  pick: ModelPick | undefined,
  on: Listener,
  signal: AbortSignal,
): Promise<void> {
  const query = new URLSearchParams({ ...place })
  const response = await fetch(`${API_BASE}/assistant/messages?${query}`, {
    method: 'POST',
    credentials: 'include',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      text,
      ...(chatId ? { chatId } : replaces && { replaces }),
      ...(pick?.id && { modelId: pick.id }),
      ...(pick?.model && { model: pick.model }),
      ...(note && { note }),
      ...(workflowId && { workflowId }),
    }),
    signal,
  })
  if (!response.ok) throw new MessageRefused(await refusalOf(response))
  await readSseStream(
    response,
    ({ event, data }) => {
      const listener = on[event as keyof AssistantEvents] as ((data: unknown) => void) | undefined
      listener?.(JSON.parse(data))
    },
    signal,
  ).catch(() => {
    // Cut off: the server ends the turn itself, and the chat is read next.
  })
}
