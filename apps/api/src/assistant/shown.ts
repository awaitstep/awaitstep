import type { AssistantChangeList, AssistantStep, AssistantVariableAsk } from '@awaitstep/ir'
import type { AssistantTurnContent } from '@awaitstep/db'
import type { AnswerPart, ToolAnswer } from './model/types.js'
import { ASK_FOR_SECRET, ASK_FOR_VARIABLE } from './tools.js'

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
  /** The hashes of the Library files it wrote. */
  wrote?: string[]
  asks?: AssistantVariableAsk[]
  /** There is no account to deploy to. */
  needsAccount?: true
  /** The workflows of one name the person has to choose from. */
  which?: string[]
  /** Its tools in order, and what was written between them. */
  steps?: AssistantStep[]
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
  const asks = calls
    .filter((call) => call.name === ASK_FOR_SECRET || call.name === ASK_FOR_VARIABLE)
    .flatMap((call) => {
      const { name, workflowId, value } = call.input as {
        name: string
        workflowId: string
        value?: string
      }
      const plain = call.name === ASK_FOR_VARIABLE && { plain: { value: value ?? '' } }
      const { workflowName } = parsed(call.answer) ?? {}
      return typeof workflowName === 'string' ? [{ name, workflowId, workflowName, ...plain }] : []
    })
  const wrote = calls
    .filter((call) => call.name === 'write_library_file')
    .flatMap((call) => parsed(call.answer)?.['hash'] ?? [])
    .filter((hash) => typeof hash === 'string')
  return {
    ...(wrote.length > 0 && { wrote }),
    ...(calls.some((call) => LIBRARY_WRITES.has(call.name)) && { libraryChanged: true }),
    ...(asks.length > 0 && { asks }),
    ...(calls.some((call) => call.name === 'list_deploy_targets' && listsNone(call.answer)) && {
      needsAccount: true,
    }),
    ...(which.length > 0 && { which: [...which] }),
    steps: parts.flatMap((part): AssistantStep[] => {
      if (part.type === 'call') return [{ tool: part.name }]
      const text = part.text.trim()
      return text ? [{ text }] : []
    }),
  }
}

/** The hashes of the Library files a chat wrote. */
export function wroteFiles(turns: readonly Pick<AssistantTurnContent, 'shown'>[]): string[] {
  return turns
    .flatMap((turn) => turn.shown)
    .flatMap((round) => (JSON.parse(round) as RoundShown).wrote ?? [])
}

/** The workflow the newest message that asked for the secret or variable wants it for. */
export function askedFor(
  turns: readonly Pick<AssistantTurnContent, 'shown'>[],
  name: string,
): string | null {
  const asks = turns
    .flatMap((turn) => turn.shown)
    .flatMap((round) => (JSON.parse(round) as RoundShown).asks ?? [])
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
