import type {
  AssistantChangeList,
  AssistantEvents,
  AssistantReason,
  AssistantTurnState,
} from '@awaitstep/ir'
import type {
  AssistantChatStore,
  AssistantSlugs,
  AssistantTurnStanding,
  AssistantUse,
} from '@awaitstep/db'
import type { RoundContent } from './conversation.js'
import {
  ModelError,
  type ModelAnswer,
  type ModelMessage,
  type ModelProblem,
  type ToolAnswer,
} from './model/types.js'
import { cut, startOf, type ToolCall, type ToolRun } from './run-tool.js'
import { shownOfCalls, shownOfLast } from './shown.js'

/** How soon a Stop ends an answer being written. */
const ASK_EVERY_MS = 5_000
/** How often a working turn says it is still there. Less often than it asks: a write costs far more than a read. */
const HEARD_EVERY_MS = 20_000
/** A turn not heard for this long is dead: its server stopped. */
export const DEAD_AFTER_MS = 60_000

/** The most characters kept of an answer that broke off. */
const WRITTEN_KEPT = 50_000

export interface TurnWork {
  turnId: string
  /** The conversation up to and with the person's message. */
  messages: ModelMessage[]
  /** What an answer is stored under, to send it back as written. */
  nativeFor: string
  /** What its answers are counted under. */
  using: Pick<AssistantUse, 'connection' | 'model'>
  rounds: number
  /** The most characters one round's answers of tools may hold together: a round is one row. */
  answersMax: number
  /** The same, of what the model itself writes in one round. */
  writesMax: number
  /** And in all rounds together. */
  writesInAll: number
  /** The most tool calls of one round that are carried out. */
  callsMax: number
  store: Pick<AssistantChatStore, 'addRound' | 'end' | 'about'>
  /** Asks whether the work may go on; `heard` also says that it does. */
  standing(heard: boolean): Promise<AssistantTurnStanding>
  ask(
    messages: readonly ModelMessage[],
    signal: AbortSignal,
    onText: (text: string) => void,
  ): Promise<ModelAnswer>
  runTool(call: ToolCall): Promise<ToolRun>
  /** What the turn changed, read once it has ended. */
  changes(): Promise<AssistantChangeList[]>
  /** Aborted when nobody listens any more. */
  gone: AbortSignal
  emit<E extends keyof AssistantEvents>(event: E, data: AssistantEvents[E]): void
  onError(error: unknown): void
}

interface Outcome {
  state: Exclude<AssistantTurnState, 'running'>
  reason: AssistantReason | null
  /** What the model wrote last, with its own form of it when it was whole. */
  last: Pick<ModelAnswer, 'parts'> & { native?: unknown }
}

const REASONS: Record<ModelProblem, AssistantReason> = {
  key: 'key',
  credit: 'credit',
  model: 'model',
  'no-tools': 'no-tools',
  'too-long': 'too-long',
  busy: 'busy',
  cut: 'cut',
  request: 'error',
}

const NOT_RUN = 'Not done: the answer was stopped first.'
const tooMany = (max: number) => `Not done: at most ${max} calls at once. Make it again on its own.`

/**
 * Answers one message: asks the model, runs the tools it calls and asks
 * again, until it has its answer or something ends it. Every round is stored
 * before the next begins, so a turn cut anywhere keeps what it did. Never throws.
 */
export async function runTurn(work: TurnWork): Promise<void> {
  const { store, turnId } = work
  const stop = new AbortController()
  const signal = AbortSignal.any([stop.signal, work.gone])
  /** Why it may not go on, when the person did not stop it. */
  let withdrawn: AssistantReason | null = null
  const heart = setInterval(() => {
    mayGoOn().catch((error: unknown) => work.onError(error))
  }, ASK_EVERY_MS)
  const messages = [...work.messages]
  let seq = 0
  let written = ''
  /** How many characters the model wrote so far, in all rounds. */
  let writes = 0
  /** What the last answer used, until it is stored. */
  let used: AssistantUse | undefined
  /** Storing the message, and each round, says it too. */
  let heardAt = Date.now()
  /** The workflow the chat was last said to be about. */
  let about: { id: string; where: AssistantSlugs } | null = null

  /** A Stop, a switch or a new model come in on other requests: asked before each step, not first at the next beat. */
  async function mayGoOn(): Promise<void> {
    if (signal.aborted) return
    const heard = Date.now() - heardAt >= HEARD_EVERY_MS
    if (heard) heardAt = Date.now()
    const standing = await work.standing(heard)
    if (standing === 'running') return
    if (standing !== 'stopped') withdrawn = standing
    stop.abort()
  }

  async function answer(): Promise<Outcome> {
    for (;;) {
      written = ''
      const reply = await work.ask(messages, signal, (text) => {
        written += text
        work.emit('text', { text })
      })
      used = { ...work.using, tokens: reply.usage ?? null }
      const wrote = JSON.stringify([reply.parts, reply.native]).length
      writes += wrote
      if (wrote > work.writesMax || writes > work.writesInAll) {
        const text = startOf(written, WRITTEN_KEPT)
        const parts = text ? [{ type: 'text' as const, text }] : []
        return {
          state: 'failed',
          reason: wrote > work.writesMax ? 'cut' : 'limit',
          last: { parts },
        }
      }
      if (reply.stop === 'refused')
        return { state: 'failed', reason: 'refused', last: noCalls(reply) }
      if (reply.stop === 'length') return { state: 'failed', reason: 'cut', last: noCalls(reply) }
      const calls = reply.parts.filter((part): part is ToolCall => part.type === 'call')
      if (reply.stop !== 'calls' || calls.length === 0) {
        return { state: 'done', reason: null, last: calls.length > 0 ? noCalls(reply) : reply }
      }
      const { answers, which } = await runCalls(calls)
      const kept = await store.addRound(
        turnId,
        seq++,
        {
          content: JSON.stringify({ parts: reply.parts, answers } satisfies RoundContent),
          shown: JSON.stringify(shownOfCalls(reply.parts, answers, which)),
          nativeFor: work.nativeFor,
          native: JSON.stringify(reply.native),
          used,
        },
        now(),
      )
      used = undefined
      heardAt = Date.now()
      written = ''
      if (!kept) return { state: 'stopped', reason: 'stopped', last: { parts: [] } }
      await mayGoOn()
      signal.throwIfAborted()
      if (seq >= work.rounds) return { state: 'failed', reason: 'limit', last: { parts: [] } }
      messages.push(
        { role: 'assistant', parts: reply.parts, native: reply.native },
        { role: 'tools', answers },
      )
    }
  }

  /** One after the other: a save and the check of it depend on that order. */
  async function runCalls(
    calls: readonly ToolCall[],
  ): Promise<{ answers: ToolAnswer[]; which: string[] }> {
    const answers: ToolAnswer[] = []
    const which: string[] = []
    let room = work.answersMax
    for (const [i, call] of calls.entries()) {
      await mayGoOn()
      if (signal.aborted) {
        answers.push({ id: call.id, name: call.name, text: NOT_RUN, isError: true })
        continue
      }
      if (i >= work.callsMax) {
        const { id, name } = call
        answers.push({ id, name, text: tooMany(work.callsMax), isError: true })
        continue
      }
      work.emit('doing', { tool: call.name })
      const { answer, workflowId, which: choices } = await work.runTool(call)
      which.push(...(choices ?? []))
      answers.push({ ...answer, text: cut(answer.text, room) })
      room = Math.max(0, room - answer.text.length)
      if (!workflowId) continue
      if (about?.id !== workflowId) {
        const where = await store.about(turnId, workflowId)
        about = where && { id: workflowId, where }
      }
      if (about) work.emit('workflow', { id: workflowId, ...about.where })
    }
    return { answers, which }
  }

  try {
    let outcome: Outcome
    try {
      outcome = await answer()
    } catch (error) {
      const last = {
        parts: written ? [{ type: 'text' as const, text: startOf(written, WRITTEN_KEPT) }] : [],
      }
      if (withdrawn) {
        outcome = { state: 'failed', reason: withdrawn, last }
      } else if (signal.aborted) {
        const reason = work.gone.aborted ? 'closed' : 'stopped'
        outcome = { state: 'stopped', reason, last }
      } else {
        work.onError(error)
        const reason = error instanceof ModelError ? REASONS[error.problem] : 'error'
        outcome = { state: 'failed', reason, last }
      }
    }
    const changes = await work.changes().catch((error: unknown) => {
      work.onError(error)
      return undefined
    })
    const { parts, native } = outcome.last
    await store.end(turnId, outcome.state, outcome.reason, now(), {
      seq,
      content: JSON.stringify({ parts } satisfies RoundContent),
      shown: JSON.stringify(shownOfLast(parts, changes)),
      nativeFor: native ? work.nativeFor : null,
      native: native ? JSON.stringify(native) : null,
      used,
    })
    work.emit('ended', { state: outcome.state, reason: outcome.reason })
  } catch (error) {
    // The database refused the last write: the turn reads as cut off once it is not heard any more.
    work.onError(error)
    work.emit('ended', { state: 'failed', reason: 'error' })
  } finally {
    clearInterval(heart)
  }
}

/** An answer kept without its unanswered calls, and so not in its provider's own form. */
function noCalls(reply: ModelAnswer): Pick<ModelAnswer, 'parts'> {
  return { parts: reply.parts.filter((part) => part.type === 'text') }
}

function now(): string {
  return new Date().toISOString()
}
