import {
  useIsMutating,
  useMutation,
  useMutationState,
  useQuery,
  useQueryClient,
} from '@tanstack/react-query'
import type { AssistantAction, AssistantChat } from '@awaitstep/ir'
import { assistantApi } from '../../lib/assistant/api'
import { testSessionKey } from '../../hooks/use-test-session'
import { refreshWorkflow } from '../../stores/assistant-store'
import { itemPageKeys } from '../../lib/workflows/item-page-cache'
import { EDITOR_NODES_KEY } from '../../lib/workflows/editor-node-keys'
import { dashKeys, invalidateAll } from './keys'

/** How often a chat is read while something in it goes on that this tab doesn't stream. */
const GOING_POLL_MS = 3_000

/** A chat read this lately is not read again as its page opens. */
const JUST_READ_MS = 5_000

const chatKeyOf = (org: string, id: string) => dashKeys.assistantPart(org, 'chat', id)

/** Whether a message can be answered, and who can see to it that it is. */
export function useAssistantStatus(org: string) {
  return useQuery({
    queryKey: dashKeys.assistantPart(org, 'status'),
    queryFn: () => assistantApi.status(org),
  })
}

/** One chat; `live` while this tab streams its answer, which is read once it has ended. */
export function useAssistantChat(org: string, id: string | null, live: boolean) {
  const client = useQueryClient()
  // A chat just begun has nothing stored that the stream doesn't show.
  const held = id !== null && client.getQueryData(chatKeyOf(org, id)) !== undefined
  return useQuery({
    queryKey: chatKeyOf(org, id ?? ''),
    queryFn: async () => {
      const before = client.getQueryData<AssistantChat>(chatKeyOf(org, id!))
      const chat = await assistantApi.chat(org, id!)
      // It went on in another tab: what was changed or decided there is shown here too.
      for (const workflowId of before ? movedOn(before, chat) : []) {
        void refreshWorkflow(workflowId)
        void client.invalidateQueries({
          queryKey: dashKeys.assistantPart(org, 'about', workflowId),
        })
      }
      return chat
    },
    enabled: id !== null && (held || !live),
    // What it is about may have moved or gone since.
    refetchOnMount: ({ state }) =>
      Date.now() - state.dataUpdatedAt > JUST_READ_MS ? 'always' : false,
    retry: false,
    refetchInterval: ({ state }) => (!live && isGoing(state.data) ? GOING_POLL_MS : false),
  })
}

/** The workflows that aren't as they were when the chat was last read. */
function movedOn(before: AssistantChat, now: AssistantChat): Set<string> {
  const moved = new Set<string>()
  const [last, turn] = [before.turns.at(-1), now.turns.at(-1)]
  if (turn && turn.state !== 'running' && (turn.id !== last?.id || turn.state !== last.state)) {
    for (const { workflowId } of turn.changes) moved.add(workflowId)
  }
  const were = new Map(before.proposals.map((of) => [of.workflowId, of.revision]))
  for (const { workflowId, revision } of now.proposals) {
    if (were.get(workflowId) !== revision) moved.add(workflowId)
    were.delete(workflowId)
  }
  return new Set([...moved, ...were.keys()])
}

/** What an ended message did on the way to its answer: read once it is opened, and the same ever after. */
export function useTurnSteps(org: string, turnId: string, open: boolean) {
  return useQuery({
    queryKey: dashKeys.assistantPart(org, 'steps', turnId),
    queryFn: () => assistantApi.steps(org, turnId),
    enabled: open,
    staleTime: Infinity,
  })
}

function isGoing(chat: AssistantChat | undefined): boolean {
  const last = chat?.turns.at(-1)
  return last?.state === 'running' || Boolean(last?.actions.some((a) => a.status === 'working'))
}

/** The viewer's newest chat about a workflow, and whether the organization has the Assistant off. */
export function useChatAbout(org: string, workflowId: string, enabled: boolean) {
  return useQuery({
    queryKey: dashKeys.assistantPart(org, 'about', workflowId),
    queryFn: () => assistantApi.chatAbout(org, workflowId),
    enabled,
  })
}

/** The workflows the viewer last had a chat about, in one project or all of them. */
export function useRecentChats(org: string, project: string | undefined, enabled: boolean) {
  return useQuery({
    queryKey: dashKeys.assistantPart(org, 'recent', project ?? ''),
    queryFn: () => assistantApi.recent(org, project),
    enabled,
    // A chat went on in an editor since.
    refetchOnMount: 'always',
  })
}

interface ActionPress {
  action: AssistantAction
  /** Carry it out, or not. */
  yes: boolean
}

const pressKey = (chatId: string) => ['assistant-press', chatId]

/** The person's answer to what the Assistant asks to do. */
export function useAnswerAction(org: string, chatId: string) {
  const client = useQueryClient()
  return useMutation({
    mutationKey: pressKey(chatId),
    meta: { toast: { success: null, error: () => null } },
    mutationFn: async ({ action, yes }: ActionPress): Promise<AssistantAction> => {
      if (yes) return assistantApi.confirm(org, action.id)
      await assistantApi.cancel(org, action.id)
      return { ...action, status: 'cancelled' }
    },
    onSuccess: (answered) => {
      client.setQueryData<AssistantChat>(chatKeyOf(org, chatId), (chat) =>
        chat ? withAction(chat, answered) : chat,
      )
      if (answered.kind === 'test' && answered.workflowId) {
        void client.invalidateQueries({ queryKey: testSessionKey(answered.workflowId) })
        return
      }
      if (answered.kind === 'publish') {
        void client.invalidateQueries({ queryKey: ['dash', 'library', org] })
        return
      }
      if (answered.kind === 'install') {
        // Also when one failed: the others are in.
        void invalidateAll(client, [
          dashKeys.orgNodes(org),
          dashKeys.resourceCounts(org),
          [EDITOR_NODES_KEY],
        ])
        return
      }
      if (answered.workflowId) void refreshWorkflow(answered.workflowId)
      void client.invalidateQueries({ queryKey: ['dash', 'items', org] })
    },
    // Out of date, or its outcome never came: the chat says which.
    onError: () => client.invalidateQueries({ queryKey: chatKeyOf(org, chatId) }),
  })
}

function withAction(chat: AssistantChat, answered: AssistantAction): AssistantChat {
  return {
    ...chat,
    turns: chat.turns.map((turn) => ({
      ...turn,
      actions: turn.actions.map((action) => (action.id === answered.id ? answered : action)),
    })),
  }
}

interface UndoPress {
  undo: readonly { id: string; workflowId: string }[]
  undone: boolean
}

/** Whether anything the chat asked for was pressed, and is on its way. */
export function usePressing(chatId: string): boolean {
  return (
    useIsMutating({
      mutationKey: pressKey(chatId),
      predicate: ({ state }) => (state.variables as ActionPress | undefined)?.yes === true,
    }) > 0
  )
}

/** When a test of this workflow was pressed that hasn't answered yet; null without one. */
export function usePressedTest(chatId: string | null, workflowId: string): number | null {
  const pressed = useMutationState({
    filters: {
      mutationKey: pressKey(chatId ?? ''),
      status: 'pending',
      predicate: ({ state }) => {
        const { action, yes } = (state.variables ?? {}) as Partial<ActionPress>
        return yes === true && action?.kind === 'test' && action.workflowId === workflowId
      },
    },
    select: ({ state }) => state.submittedAt,
  })
  return pressed.at(-1) ?? null
}

/** Takes back what a message changed, or puts it back again. */
export function useSetUndone(org: string, chatId: string) {
  const client = useQueryClient()
  return useMutation({
    // The chat shows why.
    meta: { toast: { success: null, error: () => null } },
    mutationFn: async ({ undo, undone }: UndoPress) => {
      for (const change of undo) await assistantApi.setUndone(org, change, undone)
    },
    onSettled: (_data, _error, { undo }) =>
      Promise.all([
        client.invalidateQueries({ queryKey: chatKeyOf(org, chatId) }),
        ...undo.map(({ workflowId }) => refreshWorkflow(workflowId)),
      ]),
  })
}

/** Which values a workflow has: read again whenever its variables are saved, wherever that is. */
export function useWorkflowValues(org: string, workflowId: string) {
  return useQuery({
    queryKey: [...itemPageKeys.envVars(workflowId), 'names'],
    queryFn: () => assistantApi.values(org, workflowId),
  })
}
