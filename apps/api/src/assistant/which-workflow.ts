import type { AssistantActionKind } from '@awaitstep/ir'
import type { AssistantNamesake, AssistantTurnContent } from '@awaitstep/db'
import type { RoundShown } from './shown.js'
import { ASK_FOR_SECRET, ASK_FOR_VARIABLE, WAITING_TOOLS } from './tools.js'

const CHANGES_ONE = new Set([
  'save_workflow',
  'write_project_file',
  'delete_project_file',
  'commit_project_files',
])

/** What is asked of a Library item or the organization, not of a workflow. */
const NOT_OF_ONE = new Set<AssistantActionKind>(['publish', 'install'])

/** The workflow a call would change, deploy, run, test or delete; null when it does none of these. */
export function workflowTouched(tool: string, args: Record<string, unknown>): string | null {
  if (tool === ASK_FOR_SECRET || tool === ASK_FOR_VARIABLE) return String(args['workflowId'])
  const waits = Object.hasOwn(WAITING_TOOLS, tool) && !NOT_OF_ONE.has(WAITING_TOOLS[tool]!)
  return waits || CHANGES_ONE.has(tool) ? String(args['id']) : null
}

/** The workflows the chat worked on, so another of the same name is no question any more. */
export function workedOn(turns: readonly AssistantTurnContent[]): string[] {
  return turns.flatMap((turn) => [
    ...turn.changes.map((change) => change.workflowId),
    ...turn.actions.filter((a) => !NOT_OF_ONE.has(a.kind)).map((action) => action.targetId),
  ])
}

/**
 * The workflows of one name the person was last asked to choose from, with no
 * work on one since. Only once they wrote something after it, in the message
 * now sent (`wrote`) or an earlier one: going on is no answer to which one.
 */
export function askedWhich(turns: readonly AssistantTurnContent[], wrote: boolean): string[] {
  let answered = wrote
  for (const turn of [...turns].reverse()) {
    const asked = turn.shown.flatMap((round) => (JSON.parse(round) as RoundShown).which ?? [])
    if (asked.length > 0) return answered ? asked : []
    if (workedOn([turn]).length > 0) return []
    if (turn.text !== '') answered = true
  }
  return []
}

/** Whether the person's own words name the place of this one, and of no other. */
export function saidWhere(
  text: string,
  workflowId: string,
  namesakes: readonly AssistantNamesake[],
): boolean {
  // Its own name may hold a place’s: “Sales report” says nothing of where it is.
  const words = without(text, namesakes[0]?.name ?? '')
  const said = new Set(
    namesakes.flatMap(({ id, project, workspace }) => {
      const telling = [
        ...(namesakes.some((other) => other.project !== project) ? [project] : []),
        ...(namesakes.some((other) => other.workspace !== workspace) ? [workspace] : []),
      ]
      return telling.some((place) => names(words, place)) ? [id] : []
    }),
  )
  return said.size === 1 && said.has(workflowId)
}

const wordsOf = (text: string) =>
  ` ${text
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()} `

/** Written without spaces between words. */
const UNSPACED =
  /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Thai}\p{Script=Lao}\p{Script=Khmer}\p{Script=Myanmar}]/u

/** `text` has `name` in it, as words of its own where its script has those. */
export function names(text: string, name: string): boolean {
  const wanted = wordsOf(name)
  // Only signs, such as an emoji: looked for as it is.
  if (wanted.trim() === '') return name.trim() !== '' && text.includes(name.trim())
  return wordsOf(text).includes(UNSPACED.test(name) ? wanted.trim() : wanted)
}

/** `text` with this name taken out wherever it stands. */
export function without(text: string, name: string): string {
  const wanted = wordsOf(name)
  if (wanted.trim() === '') return text
  let left = wordsOf(text)
  // Said twice in a row, the two share the space between them.
  while (left.includes(wanted)) left = left.replaceAll(wanted, ' ')
  return left
}

/** What the model is told instead: every one of that name, and to ask. */
export function whichAnswer(namesakes: readonly AssistantNamesake[], projectId: string): string {
  return JSON.stringify({
    nothingChanged: true,
    reason:
      'Several workflows have this name. Ask the person which one they mean, naming each with its project and workspace, then end your answer. Don’t pick one. One with otherProject can’t be reached in this chat: for that one they start a new chat with its project chosen.',
    workflows: namesakes.map(({ id, name, projectId: its, project, workspace }) => ({
      id,
      name,
      project,
      workspace,
      ...(its !== projectId && { otherProject: true }),
    })),
  })
}
