import type {
  AssistantAction,
  AssistantActionFacts,
  AssistantActionResult,
  AssistantChangeList,
  AssistantChat,
  AssistantChatWorkflow,
  AssistantReason,
  AssistantStep,
  AssistantTurn,
  AssistantTurnState,
} from '@awaitstep/ir'
import type { AssistantActionRow, AssistantChatContent, AssistantChatRow } from '@awaitstep/db'
import { placeOf, type RoundContent } from './conversation.js'
import type { StoredResult } from './press.js'
import type { RoundShown } from './shown.js'
import { DEAD_AFTER_MS } from './turn.js'

/** A press whose answer never came: its server stopped before it could say. */
const PRESS_LOST_MS = 15 * 60_000
const PRESS_LOST = 'The server stopped, so check for yourself whether it worked.'

export function actionView(row: AssistantActionRow, now: number): AssistantAction {
  const lost = row.status === 'working' && now - Date.parse(row.pressedAt ?? '') > PRESS_LOST_MS
  return {
    id: row.id,
    kind: row.kind,
    workflowId: row.kind === 'publish' || row.kind === 'install' ? null : row.targetId,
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

/** What a chat is about, and where that is; null when it is gone, or not theirs to see. */
export function aboutOf(chat: AssistantChatRow): AssistantChatWorkflow | null {
  const { workflowId, workflowName, projectSlug, workspaceSlug } = chat
  if (!workflowId || !workflowName || !projectSlug || !workspaceSlug) return null
  return { id: workflowId, name: workflowName, project: projectSlug, workspace: workspaceSlug }
}

/** What a message's rounds did before the answer: the tools in order, and what was written between them. */
export function stepsOf(rounds: readonly string[]): AssistantStep[] {
  return rounds.flatMap((round) => {
    const { parts, answers } = JSON.parse(round) as RoundContent
    // The round without calls is the answer itself.
    if (!answers) return []
    return parts.flatMap((part): AssistantStep[] => {
      if (part.type === 'call') return [{ tool: part.name }]
      const text = part.text.trim()
      return text ? [{ text }] : []
    })
  })
}

/** Where a workflow is, by name, on the chat's first change to it from outside it. */
function whereNamed(
  turns: AssistantChatContent['turns'],
  index: number,
  workflowId: string,
): Pick<AssistantChangeList, 'where'> {
  const turn = turns[index]!
  const at = turn.workflows.find(({ id }) => id === workflowId)
  const inside = placeOf(turn).workflow?.id === workflowId
  const before = turns
    .slice(0, index)
    .some(({ changes }) => changes.some((change) => change.workflowId === workflowId))
  if (!at || inside || before) return {}
  return { where: { project: at.projectName, workspace: at.workspaceName } }
}

/** A stored conversation as its page draws it. */
export function chatView(content: AssistantChatContent, now: number): AssistantChat {
  const { chat } = content
  return {
    id: chat.id,
    title: chat.title,
    workflow: aboutOf(chat),
    place: content.turns.at(-1)?.sentFor ?? null,
    workflows: Object.fromEntries(
      content.turns.flatMap(({ workflows }) =>
        workflows.map(({ id, project, workspace }) => [id, { project, workspace }]),
      ),
    ),
    turns: content.turns.map((turn, index): AssistantTurn => {
      const rounds = turn.shown.map((round) => JSON.parse(round) as RoundShown)
      const last = rounds.at(-1)
      const secrets = rounds.flatMap((round) => round.secrets ?? [])
      const dead = turn.status === 'running' && now - Date.parse(turn.heardAt) > DEAD_AFTER_MS
      return {
        id: turn.id,
        text: turn.text,
        note: placeOf(turn).note,
        state: dead ? 'failed' : (turn.status as AssistantTurnState),
        reason: dead ? 'closed' : (turn.reason as AssistantReason | null),
        answer: last?.answer ?? '',
        worked:
          (turn.status === 'running' && !dead) || rounds.length < (dead ? 1 : 2)
            ? null
            : Math.max(
                1,
                Math.round((Date.parse(turn.heardAt) - Date.parse(turn.createdAt)) / 1000),
              ),
        changes: (last?.changes ?? []).map((change) => ({
          ...change,
          ...whereNamed(content.turns, index, change.workflowId),
        })),
        libraryChanged: rounds.some((round) => round.libraryChanged),
        undo: turn.changes
          .filter((change) => change.state !== 'mixed')
          .map(({ id, workflowId, workflowName, state, current }) => ({
            id,
            workflowId,
            workflowName,
            undone: state === 'undone',
            current,
          })),
        actions: turn.actions.map((action) => {
          const view = actionView(action, now)
          // The conversation went on: only the last message's buttons count.
          const passed = view.status === 'waiting' && index < content.turns.length - 1
          return passed ? { ...view, status: 'cancelled' as const } : view
        }),
        needsAccount: rounds.some((round) => round.needsAccount),
        secrets: secrets.filter((ask, i) => secrets.findIndex((s) => s.name === ask.name) === i),
      }
    }),
  }
}
