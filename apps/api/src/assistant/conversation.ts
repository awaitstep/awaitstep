import type { AssistantActionFacts, AssistantChangeList, AssistantNote } from '@awaitstep/ir'
import type { AssistantActionRow, AssistantChatContent, AssistantTurnRow } from '@awaitstep/db'
import type { AnswerPart, ModelMessage, ToolAnswer } from './model/types.js'

/** Where a message was sent from, and what the person did since the last one. Kept with it, so it reads the same each time. */
export interface TurnPlace {
  project: { id: string; name: string }
  workspace: { id: string; name: string } | null
  workflow: { id: string; name: string; kind: string } | null
  role: string | null
  since: string[]
  note: AssistantNote | null
}

/** One answer of the model with the answers its tool calls got. */
export interface RoundContent {
  parts: AnswerPart[]
  answers?: ToolAnswer[]
  /** On a turn's last round: what the turn changed. */
  changes?: AssistantChangeList[]
}

export function placeOf(turn: Pick<AssistantTurnRow, 'place'>): TurnPlace {
  return JSON.parse(turn.place) as TurnPlace
}

const NOTE_TEXT = {
  continue: () => 'Continue where you stopped.',
  'secret-saved': (name: string) =>
    `I saved ${name} as a secret in Variables. Hand it to the workflow and go on.`,
}

/** The words a note stands for, to the model and as the chat's title. */
export function noteText(note: AssistantNote): string {
  return note.kind === 'continue' ? NOTE_TEXT.continue() : NOTE_TEXT['secret-saved'](note.name)
}

/** The person's message as the model reads it: where they are first, told apart from their words. */
export function userMessage(text: string, place: TurnPlace): string {
  const { note, since, ...where } = place
  const context = JSON.stringify({ ...where, ...(since.length > 0 && { since }) }, null, 1)
  // Names are other people's words: none can end the block early.
  return `<context>\n${context.replace(/</g, '\\u003c')}\n</context>\n\n${note ? noteText(note) : text}`
}

/** How an answer that did not finish reads to the model: the same words each time it is sent. */
function closing(turn: Pick<AssistantTurnRow, 'status' | 'reason'>): string {
  if (turn.status === 'done') return '(No answer.)'
  if (turn.reason === 'stopped') return '(The person stopped this answer here.)'
  if (turn.reason === 'limit') return '(Paused here: this message used all its steps.)'
  return '(This answer was cut off here.)'
}

/** The conversation so far, as a model is sent it. Its own words go back as it wrote them only to the setup that wrote them. */
export function modelMessages(content: AssistantChatContent, nativeFor: string): ModelMessage[] {
  const messages: ModelMessage[] = []
  for (const turn of content.turns) {
    messages.push({ role: 'user', text: userMessage(turn.text, placeOf(turn)) })
    let answered = false
    for (const round of content.rounds) {
      if (round.turnId !== turn.id) continue
      const { parts, answers } = JSON.parse(round.content) as RoundContent
      answered = !answers
      if (!answers && parts.length === 0) {
        messages.push({ role: 'assistant', parts: [{ type: 'text', text: closing(turn) }] })
        continue
      }
      const native = round.native && round.nativeFor === nativeFor ? JSON.parse(round.native) : null
      messages.push({ role: 'assistant', parts, ...(native && { native }) })
      if (answers) messages.push({ role: 'tools', answers })
    }
    if (!answered) {
      messages.push({ role: 'assistant', parts: [{ type: 'text', text: closing(turn) }] })
    }
  }
  return messages
}

const DID: Record<AssistantActionRow['kind'], [asked: string, done: string]> = {
  deploy: ['Deploy', 'deployed'],
  run: ['Run', 'run'],
  test: ['Test', 'tested'],
  'take-down': ['Take down', 'taken down'],
  delete: ['Delete', 'deleted'],
}

/** What became of the last message's buttons and changes, for the next message to say. */
export function sinceLast(content: AssistantChatContent): string[] {
  const last = content.turns.at(-1)
  if (!last) return []
  const actions = content.actions
    .filter((action) => action.turnId === last.id)
    .map((action) => {
      const { workflowName } = JSON.parse(action.facts) as AssistantActionFacts
      const [asked, done] = DID[action.kind]
      switch (action.status) {
        case 'done':
          return `${workflowName} was ${done}. Result: ${(action.result ?? '').slice(0, 4000)}`
        case 'failed':
          return `The person pressed ${asked} for ${workflowName}, and it failed: ${(action.result ?? '').slice(0, 4000)}`
        case 'working':
          return `${asked} for ${workflowName} was pressed and is still going.`
        case 'cancelled':
          return `The person said no to ${asked} for ${workflowName}.`
        default:
          return `The person did not press ${asked} for ${workflowName}; that button no longer counts.`
      }
    })
  const undone = content.changes
    .filter((change) => change.turnId === last.id && change.state === 'undone')
    .map((change) => `The person undid your last changes to ${change.workflowName}.`)
  return [...actions, ...undone]
}
