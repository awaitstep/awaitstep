import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import type { AssistantAction, AssistantChat, AssistantSecretAsk } from '@awaitstep/ir'
import { assistantApi } from '../../lib/assistant/api'
import { ApiError } from '../../lib/api-client'
import { dashboardApi } from '../../lib/dashboard-api'
import type { WorkspaceSlugs } from '../../lib/dashboard-paths'
import { testSessionKey } from '../../hooks/use-test-session'
import { refreshWorkflow } from '../../stores/assistant-store'
import { EDITOR_NODES_KEY } from '../../lib/workflows/editor-node-keys'
import { dashKeys, invalidateAll } from './keys'
import { variableKeys } from './variables'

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
      // It ended in another tab: what it changed there is shown here too.
      if (isGoing(before) && !isGoing(chat)) {
        for (const { workflowId } of chat.turns.at(-1)?.changes ?? []) {
          void refreshWorkflow(workflowId)
        }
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

interface ActionPress {
  action: AssistantAction
  /** Carry it out, or not. */
  yes: boolean
}

/** The person's answer to what the Assistant asks to do. */
export function useAnswerAction(org: string, chatId: string) {
  const client = useQueryClient()
  return useMutation({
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

/** A secret typed into the chat's own field: it goes to the Variables of the workflow's workspace, and nowhere else. */
export function useSaveSecret({ org, project }: WorkspaceSlugs, ask: AssistantSecretAsk) {
  const { name, workspaceId } = ask
  const client = useQueryClient()
  return useMutation({
    meta: { toast: { success: null, error: () => null } },
    mutationFn: async (value: string) => {
      try {
        await dashboardApi.createVariable(
          { org, project, workspaceId },
          { name, value, isSecret: true },
        )
      } catch (error) {
        if (error instanceof ApiError && error.status === 403) {
          throw new ApiError(`A workspace admin has to add ${name} in Variables.`, 403)
        }
        throw error
      }
    },
    onSuccess: () =>
      Promise.all(variableKeys(org).map((queryKey) => client.invalidateQueries({ queryKey }))),
  })
}
