import type {
  AssistantAction,
  AssistantActionFacts,
  AssistantActionResult,
  AssistantChat,
  AssistantReason,
  AssistantTurn,
  AssistantTurnState,
} from '@awaitstep/ir'
import type { AssistantActionRow, AssistantChatContent } from '@awaitstep/db'
import { placeOf, type RoundContent } from './conversation.js'
import type { StoredResult } from './press.js'
import { ASK_FOR_SECRET } from './tools.js'
import { DEAD_AFTER_MS } from './turn.js'

const LIBRARY_WRITES = new Set([
  'create_library_item',
  'write_library_file',
  'publish_library_item',
])

/** A press whose answer never came: its server stopped before it could say. */
const PRESS_LOST_MS = 15 * 60_000
const PRESS_LOST = 'The server stopped, so check for yourself whether it worked.'

export function actionView(row: AssistantActionRow, now: number): AssistantAction {
  const lost = row.status === 'working' && now - Date.parse(row.pressedAt ?? '') > PRESS_LOST_MS
  return {
    id: row.id,
    kind: row.kind,
    workflowId: row.workflowId,
    facts: JSON.parse(row.facts) as AssistantActionFacts,
    status: lost ? 'failed' : row.status,
    stale: row.stale,
    result: lost ? { error: PRESS_LOST } : row.result ? shownResult(row.result) : null,
  }
}

function shownResult(stored: string): AssistantActionResult {
  const { detail: _detail, ...shown } = JSON.parse(stored) as StoredResult
  return shown
}

/** A stored conversation as its page draws it: no tool's answer, no provider's form, no id of a call. */
export function chatView(content: AssistantChatContent, now: number): AssistantChat {
  const { chat } = content
  return {
    id: chat.id,
    title: chat.title,
    workflow:
      chat.workflowId && chat.workflowName
        ? { id: chat.workflowId, name: chat.workflowName }
        : null,
    turns: content.turns.map((turn, index): AssistantTurn => {
      const rounds = content.rounds
        .filter((round) => round.turnId === turn.id)
        .map((round) => JSON.parse(round.content) as RoundContent)
      const last = rounds.at(-1)
      const calls = rounds.flatMap(({ parts, answers = [] }) =>
        parts.flatMap((part) =>
          part.type === 'call' && answers.some((a) => a.id === part.id && !a.isError) ? [part] : [],
        ),
      )
      const secrets = calls
        .filter((call) => call.name === ASK_FOR_SECRET)
        .map((call) => call.input as { name: string; workflowId: string })
        .map(({ name, workflowId }) => ({ name, workflowId }))
      const dead = turn.status === 'running' && now - Date.parse(turn.heardAt) > DEAD_AFTER_MS
      return {
        id: turn.id,
        text: turn.text,
        note: placeOf(turn).note,
        state: dead ? 'failed' : (turn.status as AssistantTurnState),
        reason: dead ? 'closed' : (turn.reason as AssistantReason | null),
        answer: last && !last.answers ? textOf(last) : '',
        changes: last?.changes ?? [],
        libraryChanged: calls.some((call) => LIBRARY_WRITES.has(call.name)),
        undo: content.changes
          .filter((change) => change.turnId === turn.id && change.state !== 'mixed')
          .map(({ id, workflowId, workflowName, state, current }) => ({
            id,
            workflowId,
            workflowName,
            undone: state === 'undone',
            current,
          })),
        actions: content.actions
          .filter((action) => action.turnId === turn.id)
          .map((action) => {
            const view = actionView(action, now)
            // The conversation went on: only the last message's buttons count.
            const passed = view.status === 'waiting' && index < content.turns.length - 1
            return passed ? { ...view, status: 'cancelled' as const } : view
          }),
        needsAccount: calls.some(
          (call) => call.name === 'list_deploy_targets' && listsNone(answerOf(rounds, call.id)),
        ),
        secrets: secrets.filter((ask, i) => secrets.findIndex((s) => s.name === ask.name) === i),
      }
    }),
  }
}

function answerOf(rounds: readonly RoundContent[], callId: string): string | undefined {
  return rounds.flatMap((round) => round.answers ?? []).find((a) => a.id === callId)?.text
}

/** Whether a tool's answer is a list with nothing in it. */
function listsNone(text: string | undefined): boolean {
  try {
    const body: unknown = JSON.parse(text ?? '')
    const list = Array.isArray(body) ? body : (body as { data?: unknown } | null)?.data
    return Array.isArray(list) && list.length === 0
  } catch {
    return false
  }
}

function textOf({ parts }: RoundContent): string {
  return parts.flatMap((part) => (part.type === 'text' ? [part.text] : [])).join('\n\n')
}
