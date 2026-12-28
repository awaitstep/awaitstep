import { create } from 'zustand'
import type {
  AssistantCodePiece,
  AssistantEvents,
  AssistantMention,
  AssistantNote,
  AssistantStep,
} from '@awaitstep/ir'
import { dashKeys } from '../data/dashboard/keys'
import { assistantApi } from '../lib/assistant/api'
import {
  MessageRefused,
  sendMessage,
  type MessageInput,
  type Refusal,
} from '../lib/assistant/send-message'
import type { WorkspaceSlugs } from '../lib/dashboard-paths'
import { getQueryClient } from '../lib/query-client'
import { itemPageKey } from '../lib/workflows/item-page-cache'
import { useModelPickStore } from './model-pick-store'

/** The longest Stop waits for the server to say what was finished. */
const STOP_WAIT_MS = 8_000

/** An answer being written in this tab. */
export interface LiveAnswer {
  place: WorkspaceSlugs
  /** Null until the message was taken. */
  chatId: string | null
  turnId: string | null
  /** The person's message. */
  text: string
  note: AssistantNote | null
  mentions: AssistantMention[]
  code: AssistantCodePiece[]
  /** The workflows it was asked about or has changed: nobody edits them here meanwhile. */
  workflowIds: string[]
  /** The workflow it last made or changed, and where that is. */
  built: AssistantEvents['workflow'] | null
  /** Since the last tool: the answer, unless another tool follows. */
  written: string
  /** The tools it used, and what it wrote before each. */
  steps: AssistantStep[]
  doing: string | null
  stopping: boolean
}

/** A message that was not taken, kept to send again. */
export interface RefusedMessage extends Refusal {
  input: MessageInput
}

/**
 * `held`: it never left, so the box keeps it. `refused`: the thread shows it,
 * and why, to send again.
 */
export type Sent = 'taken' | 'refused' | 'held'

interface AssistantState {
  /** By `chatKey`: they go on while the person is on another page. */
  answers: Record<string, LiveAnswer>
  refused: Record<string, RefusedMessage>
  send: (input: MessageInput, onTaken?: (chatId: string) => void) => Promise<Sent>
  stop: (key: string) => void
  dismiss: (key: string) => void
  /** A first message that was refused goes along when another place is picked for it. */
  rehome: (from: WorkspaceSlugs, to: WorkspaceSlugs) => void
}

/** A chat, or the one about to start: in a project, or beside one of its workflows. */
export function chatKey(
  chatId: string | null,
  { org, project }: WorkspaceSlugs,
  workflowId?: string,
): string {
  return chatId ?? `new:${org}/${project}/${workflowId ?? ''}`
}

/** The chat that is answering about a workflow, once it has an id. */
export function chatAbout(answers: Record<string, LiveAnswer>, workflowId: string): string | null {
  const live = Object.values(answers).find((answer) => answer.workflowIds.includes(workflowId))
  return live?.chatId ?? null
}

const aborts = new Map<string, AbortController>()

function without<T>(record: Record<string, T>, key: string): Record<string, T> {
  const { [key]: _gone, ...rest } = record
  return rest
}

/** The query of what Steppy proposes in a workflow, laid over it. */
export const PROPOSED_DRAFT_KEY = 'assistant-proposed-draft'

/** What of a workflow the Assistant may have changed is read again. */
export function refreshWorkflow(workflowId: string): Promise<unknown> {
  const client = getQueryClient()
  return Promise.all([
    client.invalidateQueries({ queryKey: ['workflow-full', workflowId] }),
    client.invalidateQueries({ queryKey: ['workflow-source', workflowId] }),
    client.invalidateQueries({ queryKey: itemPageKey(workflowId) }),
    client.invalidateQueries({ queryKey: [PROPOSED_DRAFT_KEY, workflowId] }),
  ])
}

function warnOnLeave(event: BeforeUnloadEvent) {
  event.preventDefault()
}

/**
 * The answers the Assistant is writing for this tab. They live outside the
 * pages: the server stops working once nobody listens, and going to another
 * page is no reason to.
 */
export const useAssistantStore = create<AssistantState>()((set, get) => {
  const patch = (key: string, change: (answer: LiveAnswer) => Partial<LiveAnswer>) =>
    set((s) => {
      const answer = s.answers[key]
      return answer ? { answers: { ...s.answers, [key]: { ...answer, ...change(answer) } } } : s
    })

  async function send(input: MessageInput, onTaken?: (chatId: string) => void): Promise<Sent> {
    const { place, workflowId } = input
    let key = chatKey(input.chatId, place, workflowId)
    if (get().answers[key]) return 'held'
    const abort = new AbortController()
    let taken = false
    aborts.set(key, abort)
    set((s) => ({
      refused: without(s.refused, key),
      answers: {
        ...s.answers,
        [key]: {
          place,
          chatId: input.chatId,
          turnId: null,
          text: input.text,
          note: input.note ?? null,
          mentions: input.mentions ?? [],
          code: input.code ?? [],
          workflowIds: workflowId ? [workflowId] : [],
          built: null,
          written: '',
          steps: [],
          doing: null,
          stopping: false,
        },
      },
    }))
    window.addEventListener('beforeunload', warnOnLeave)

    try {
      await sendMessage(
        input,
        useModelPickStore.getState().picks[place.org],
        {
          begun: ({ chatId, turnId }) => {
            taken = true
            const from = key
            key = chatId
            aborts.delete(from)
            aborts.set(key, abort)
            set((s) => ({
              answers: {
                ...without(s.answers, from),
                [key]: { ...s.answers[from]!, chatId, turnId },
              },
            }))
            onTaken?.(chatId)
          },
          text: ({ text }) => patch(key, (a) => ({ written: a.written + text, doing: null })),
          doing: ({ tool }) =>
            patch(key, ({ written, steps }) => {
              const text = written.trim()
              return {
                written: '',
                steps: [...steps, ...(text ? [{ text }] : []), { tool }],
                doing: tool,
              }
            }),
          workflow: (built) => {
            const { id } = built
            patch(key, (a) => ({
              built,
              workflowIds: a.workflowIds.includes(id) ? a.workflowIds : [...a.workflowIds, id],
            }))
            void refreshWorkflow(id)
          },
        },
        abort.signal,
      )
    } catch (error) {
      // Stopped before it was taken counts too: what was typed is not lost.
      if (!taken) {
        const refusal: Refusal =
          error instanceof MessageRefused ? error.refusal : { problem: 'other' }
        set((s) => ({ refused: { ...s.refused, [key]: { ...refusal, input } } }))
      }
    }

    if (taken) {
      const answer = get().answers[key]
      if (answer?.turnId) {
        // What is open stays open as the stored answer takes its place.
        getQueryClient().setQueryData(
          dashKeys.assistantPart(place.org, 'steps', answer.turnId),
          answer.steps,
        )
      }
      await readAgain(place, key, answer?.workflowIds ?? [])
    }
    aborts.delete(key)
    set((s) => ({ answers: without(s.answers, key) }))
    if (Object.keys(get().answers).length === 0) {
      window.removeEventListener('beforeunload', warnOnLeave)
    }
    return taken ? 'taken' : 'refused'
  }

  function stop(key: string) {
    const answer = get().answers[key]
    if (!answer || answer.stopping) return
    const abort = aborts.get(key)
    // Not taken yet: there is nothing to end on the server but the request.
    if (!answer.chatId || !answer.turnId) {
      abort?.abort()
      return
    }
    patch(key, () => ({ stopping: true }))
    const giveUp = () => abort?.abort()
    assistantApi.stop(answer.place.org, answer.chatId).catch(giveUp)
    setTimeout(giveUp, STOP_WAIT_MS)
  }

  return {
    answers: {},
    refused: {},
    send,
    stop,
    dismiss: (key) => set((s) => ({ refused: without(s.refused, key) })),
    rehome: (from, to) =>
      set((s) => {
        const message = s.refused[chatKey(null, from)]
        if (!message) return s
        const input = { ...message.input, place: to }
        const rest = without(s.refused, chatKey(null, from))
        return { refused: { ...rest, [chatKey(null, to)]: { ...message, input } } }
      }),
  }
})

/** The answer has ended: the chat as stored takes its place, and what it changed is read again. */
async function readAgain({ org, project }: WorkspaceSlugs, chatId: string, workflowIds: string[]) {
  const client = getQueryClient()
  void client.invalidateQueries({ queryKey: dashKeys.items(org, project) })
  void client.invalidateQueries({ queryKey: dashKeys.workspaces(org, project) })
  await Promise.all([
    // Each may have its first chat now, or another one, or changes that wait.
    ...workflowIds.map((id) =>
      client.invalidateQueries({ queryKey: dashKeys.assistantPart(org, 'about', id) }),
    ),
    ...workflowIds.map(refreshWorkflow),
    client
      .fetchQuery({
        queryKey: dashKeys.assistantPart(org, 'chat', chatId),
        queryFn: () => assistantApi.chat(org, chatId),
        staleTime: 0,
      })
      // Its page reads it, and says so when it can't.
      .catch(() => undefined),
  ])
}
