import type {
  AssistantActionFacts,
  AssistantCodePiece,
  AssistantMention,
  AssistantNote,
} from '@awaitstep/ir'
import type {
  AssistantActionRow,
  AssistantChatContent,
  AssistantProposalOfChat,
  AssistantRoundRow,
  AssistantTurnRow,
} from '@awaitstep/db'
import type { AnswerPart, ModelMessage, ToolAnswer } from './model/types.js'
import { changesOf, type StoredChange } from './proposal/stored.js'
import { startOf } from './run-tool.js'

/** Where a message was sent from, and what the person did since the last one. Kept with it, so it reads the same each time. */
export interface TurnPlace {
  project: { id: string; name: string }
  workspace: { id: string; name: string } | null
  workflow: { id: string; name: string; kind: string } | null
  /** The run whose page was open, as it was then. */
  run?: { id: string; status: string }
  /** What the `@` and `#` names in the message point to. */
  mentions?: AssistantMention[]
  /** The files, or lines of them, it was sent with. */
  code?: AssistantCodePiece[]
  role: string | null
  since: string[]
  note: AssistantNote | null
}

/** One answer of the model with the answers its tool calls got. */
export interface RoundContent {
  parts: AnswerPart[]
  answers?: ToolAnswer[]
}

export function placeOf(turn: Pick<AssistantTurnRow, 'place'>): TurnPlace {
  const place = JSON.parse(turn.place) as TurnPlace
  // TODO before the first commit: notes of one name were only ever stored by a local build.
  const old = place.note as unknown as { kind: string; name?: string } | null
  if (!old?.name) return place
  const secret = old.kind === 'secret-saved'
  const note = {
    kind: 'saved' as const,
    secrets: secret ? [old.name] : [],
    plain: secret ? [] : [old.name],
  }
  return { ...place, note }
}

/** The words a note stands for, to the model and as the chat's title. */
export function noteText(note: AssistantNote): string {
  if (note.kind === 'continue') return 'Continue where you stopped.'
  const saved = [...note.secrets.map((name) => `${name} (a secret)`), ...note.plain]
  return `I saved ${saved.join(', ')} in the workflow’s variables: it has them now. Go on.`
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

/** After a message whose work is no longer sent along. */
const LEFT_OUT =
  '(What you looked up and did for this message is left out here, to keep the conversation short. Read again what you need.)'

/** Ids every provider takes back: one refuses all but nine letters or digits. */
function idsOfOurOwn() {
  let made = 0
  return (parts: AnswerPart[], answers: ToolAnswer[] | undefined) => {
    const ids = new Map<string, string>()
    const own = parts.map((part): AnswerPart => {
      if (part.type !== 'call') return part
      const id = `c${String(++made).padStart(8, '0')}`
      ids.set(part.id, id)
      return { ...part, id }
    })
    return { parts: own, answers: answers?.map((a) => ({ ...a, id: ids.get(a.id) ?? a.id })) }
  }
}

/**
 * The conversation so far, as a model is sent it. Its own words go back as it
 * wrote them only to the setup that wrote them.
 */
export function modelMessages(
  turns: readonly AssistantTurnRow[],
  stored: readonly AssistantRoundRow[],
  nativeFor: string,
): ModelMessage[] {
  const messages: ModelMessage[] = []
  const withOwnIds = idsOfOurOwn()
  // Nothing after a round that is left out was thought about the conversation as it now reads.
  let edited = false
  for (const turn of turns) {
    const rounds = stored.filter((round) => round.turnId === turn.id)
    const shortened = rounds.some((round) => round.content === null)
    edited ||= shortened
    const text = userMessage(turn.text, placeOf(turn))
    messages.push({ role: 'user', text: shortened ? `${text}\n\n${LEFT_OUT}` : text })
    let answered = false
    for (const round of rounds) {
      if (round.content === null) continue
      const { parts: wrote, answers: got } = JSON.parse(round.content) as RoundContent
      const said = wrote.filter((part) => part.type === 'call' || part.text.trim() !== '')
      if (said.length === 0) continue
      answered = !got
      const native = round.native !== null && round.nativeFor === nativeFor
      const { parts, answers } = native ? { parts: said, answers: got } : withOwnIds(said, got)
      messages.push({
        role: 'assistant',
        parts,
        ...(native && { native: JSON.parse(round.native!) as unknown }),
        ...(edited && { edited }),
      })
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
  variables: ['Allow', 'handed the variables'],
  publish: ['Publish', 'published'],
  install: ['Install', 'installed'],
}

/** What became of the last message's buttons and changes, for the next message to say. */
export function sinceLast(
  content: AssistantChatContent,
  proposals: readonly AssistantProposalOfChat[],
): string[] {
  const last = content.turns.at(-1)
  if (!last) return []
  const actions = last.actions.map((action) => {
    const facts = JSON.parse(action.facts) as AssistantActionFacts
    const name = facts.nodes?.map((node) => node.name).join(', ') ?? facts.name
    const [asked, done] = DID[action.kind]
    switch (action.status) {
      case 'done':
        return `${name} was ${done}. Result: ${startOf(action.result ?? '', 4000)}`
      case 'failed':
        return `The person pressed ${asked} for ${name}, and it failed: ${startOf(action.result ?? '', 4000)}`
      case 'working':
        return `${asked} for ${name} was pressed and is still going.`
      case 'cancelled':
        return `The person said no to ${asked} for ${name}.`
      default:
        return `The person did not press ${asked} for ${name}; that button no longer counts.`
    }
  })
  const undone = last.changes
    .filter((change) => change.state === 'undone')
    .map((change) => `The person undid your last changes to ${change.workflowName}.`)
  const decided = proposals.flatMap((proposal) => {
    const changes = changesOf(proposal)
    const about = (state: StoredChange['state']) =>
      changes
        .filter((change) => change.state === state && (state === 'waiting' || since(change, last)))
        .map(({ name }) => name)
        .join(', ')
    const [kept, discarded, waiting] = [about('kept'), about('discarded'), about('waiting')]
    const name = proposal.workflowName
    return [
      ...(kept
        ? [`The person kept your changes to these in ${name}, and they are saved: ${kept}.`]
        : []),
      ...(discarded
        ? [`The person discarded your changes to these in ${name}; they are gone: ${discarded}.`]
        : []),
      ...(waiting
        ? [`Your changes to these in ${name} still wait for the person: ${waiting}.`]
        : []),
    ]
  })
  return [...actions, ...undone, ...decided]
}

const since = (change: StoredChange, turn: Pick<AssistantTurnRow, 'createdAt'>) =>
  change.at !== undefined && Date.parse(change.at) > Date.parse(turn.createdAt)
