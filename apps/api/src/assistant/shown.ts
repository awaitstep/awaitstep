import type { AssistantChangeList, AssistantSecretAsk } from '@awaitstep/ir'
import type { AssistantTurnContent } from '@awaitstep/db'
import type { AnswerPart, ToolAnswer } from './model/types.js'
import { ASK_FOR_SECRET } from './tools.js'

const LIBRARY_WRITES = new Set(['create_library_item', 'write_library_file'])

/**
 * What a chat's page draws of a round, worked out as it is stored: no tool's
 * answer, no provider's form, no id of a call.
 */
export interface RoundShown {
  /** The answer's text; only on a turn's last round. */
  answer?: string
  /** What the turn changed; only on its last round. */
  changes?: AssistantChangeList[]
  libraryChanged?: true
  secrets?: AssistantSecretAsk[]
  /** There is no account to deploy to. */
  needsAccount?: true
  /** The workflows of one name the person has to choose from. */
  which?: string[]
}

/** A round with tool calls: what of them the page has something for. */
export function shownOfCalls(
  parts: readonly AnswerPart[],
  answers: readonly ToolAnswer[],
  which: readonly string[] = [],
): RoundShown {
  const calls = parts.flatMap((part) => {
    if (part.type !== 'call') return []
    const answer = answers.find((a) => a.id === part.id)
    return answer && !answer.isError ? [{ ...part, answer: answer.text }] : []
  })
  const secrets = calls
    .filter((call) => call.name === ASK_FOR_SECRET)
    .flatMap((call) => {
      const { name, workflowId } = call.input as { name: string; workflowId: string }
      const { workflowName, workspaceId } = parsed(call.answer) ?? {}
      return typeof workflowName === 'string' && typeof workspaceId === 'string'
        ? [{ name, workflowId, workflowName, workspaceId }]
        : []
    })
  return {
    ...(calls.some((call) => LIBRARY_WRITES.has(call.name)) && { libraryChanged: true }),
    ...(secrets.length > 0 && { secrets }),
    ...(calls.some((call) => call.name === 'list_deploy_targets' && listsNone(call.answer)) && {
      needsAccount: true,
    }),
    ...(which.length > 0 && { which: [...which] }),
  }
}

/** The workflow the newest message that asked for the secret wants it for. */
export function askedFor(
  turns: readonly Pick<AssistantTurnContent, 'shown'>[],
  name: string,
): string | null {
  const asks = turns
    .flatMap((turn) => turn.shown)
    .flatMap((round) => (JSON.parse(round) as RoundShown).secrets ?? [])
  return asks.filter((ask) => ask.name === name).at(-1)?.workflowId ?? null
}

/** The round a turn ends with. */
export function shownOfLast(
  parts: readonly AnswerPart[],
  changes: AssistantChangeList[] | undefined,
): RoundShown {
  const answer = parts.flatMap((part) => (part.type === 'text' ? [part.text] : [])).join('\n\n')
  return { ...(answer && { answer }), ...(changes?.length && { changes }) }
}

/** Whether a tool's answer is a list with nothing in it. */
function listsNone(text: string): boolean {
  const body = parsed(text)
  const list = Array.isArray(body) ? body : body?.['data']
  return Array.isArray(list) && list.length === 0
}

/** A tool's answer; null when it was cut, or is not JSON. */
function parsed(text: string): Record<string, unknown> | null {
  try {
    return JSON.parse(text) as Record<string, unknown> | null
  } catch {
    return null
  }
}
