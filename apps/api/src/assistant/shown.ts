import type { AssistantChangeList } from '@awaitstep/ir'
import type { AnswerPart, ToolAnswer } from './model/types.js'
import { ASK_FOR_SECRET } from './tools.js'

const LIBRARY_WRITES = new Set([
  'create_library_item',
  'write_library_file',
  'publish_library_item',
])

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
  secrets?: { name: string; workflowId: string }[]
  /** There is no account to deploy to. */
  needsAccount?: true
}

/** A round with tool calls: what of them the page has something for. */
export function shownOfCalls(
  parts: readonly AnswerPart[],
  answers: readonly ToolAnswer[],
): RoundShown {
  const calls = parts.flatMap((part) => {
    if (part.type !== 'call') return []
    const answer = answers.find((a) => a.id === part.id)
    return answer && !answer.isError ? [{ ...part, answer: answer.text }] : []
  })
  const secrets = calls
    .filter((call) => call.name === ASK_FOR_SECRET)
    .map((call) => call.input as { name: string; workflowId: string })
    .map(({ name, workflowId }) => ({ name, workflowId }))
  return {
    ...(calls.some((call) => LIBRARY_WRITES.has(call.name)) && { libraryChanged: true }),
    ...(secrets.length > 0 && { secrets }),
    ...(calls.some((call) => call.name === 'list_deploy_targets' && listsNone(call.answer)) && {
      needsAccount: true,
    }),
  }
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
  try {
    const body: unknown = JSON.parse(text)
    const list = Array.isArray(body) ? body : (body as { data?: unknown } | null)?.data
    return Array.isArray(list) && list.length === 0
  } catch {
    return false
  }
}
