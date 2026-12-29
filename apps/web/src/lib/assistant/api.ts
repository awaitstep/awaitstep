import type {
  AssistantAction,
  AssistantChat,
  AssistantMentionOption,
  AssistantModelUsage,
  AssistantPlaceNames,
  AssistantProposedDraft,
  AssistantProviderOption,
  AssistantRecent,
  AssistantSettings,
  AssistantFirstModel,
  AssistantStatus,
  AssistantStep,
  AssistantSwitchedModel,
  AssistantUsage,
  AssistantUsageDays,
  AssistantWorkflowUsage,
  AssistantWorkflowValues,
} from '@awaitstep/ir'
import type { ModelPick } from '../../stores/model-pick-store'
import { request } from '../api-client'
import { apiPath } from '../api-path'
import type { WorkspaceSlugs } from '../dashboard-paths'
import type { ModelHome } from './model-home'

/** A model as the dialog sends it; no key keeps the saved one. */
export interface ModelInput {
  /** What it is called, where there can be several; left out, a new one goes by its provider's name. */
  name?: string
  provider: string
  /** Left out, the provider starts with its own. */
  models?: string[]
  address?: string
  key?: string
  /** The revision the dialog was opened on; null for a first model. */
  opened: string | null
}

const inOrg = (path: string, org: string) => `/assistant${path}?org=${encodeURIComponent(org)}`

function modelPath({ path, query, several }: ModelHome, id?: string): string {
  if (!several) return `${path}/model${query}`
  return `${path}${id ? apiPath`/models/${id}` : '/models'}${query}`
}

// The Assistant's requests, but for a message (`send-message.ts`).
export const assistantApi = {
  status: (org: string) => request<AssistantStatus>(inOrg('/status', org)),
  firstModel: (org: string) => request<AssistantFirstModel>(inOrg('/first-model', org)),
  settings: (org: string) => request<AssistantSettings>(inOrg('/settings', org)),
  modelUsage: (org: string, days: AssistantUsageDays) =>
    request<AssistantUsage<AssistantModelUsage>>(
      `${inOrg('/settings/usage/models', org)}&days=${days}`,
    ),
  workflowUsage: (org: string, days: AssistantUsageDays) =>
    request<AssistantUsage<AssistantWorkflowUsage>>(
      `${inOrg('/settings/usage/workflows', org)}&days=${days}`,
    ),
  setOff: (org: string, off: boolean) =>
    request<void>(inOrg('/settings/off', org), { method: 'PUT', body: JSON.stringify({ off }) }),

  chat: (org: string, id: string) => request<AssistantChat>(inOrg(apiPath`/chats/${id}`, org)),
  chatAbout: (org: string, workflowId: string) =>
    request<{ off: boolean; chatId: string | null; waiting: boolean }>(
      inOrg(apiPath`/workflows/${workflowId}/chat`, org),
    ),
  values: (org: string, workflowId: string) =>
    request<AssistantWorkflowValues>(inOrg(apiPath`/workflows/${workflowId}/values`, org)),
  /** What a message can point to with "@" in a place; not the workflow it is about. */
  mentions: async (place: WorkspaceSlugs, workflowId: string | undefined, search: string) => {
    const query = new URLSearchParams({ ...place, search, ...(workflowId && { workflowId }) })
    return (await request<{ data: AssistantMentionOption[] }>(`/assistant/mentions?${query}`)).data
  },
  /** The nodes it can point to with "#", where no editor has them. */
  nodes: async (org: string, workflowId: string, search: string) =>
    (
      await request<{ data: AssistantMentionOption[] }>(
        `${inOrg(apiPath`/workflows/${workflowId}/nodes`, org)}&search=${encodeURIComponent(search)}`,
      )
    ).data,
  /** What Steppy proposes in a workflow, laid over it; null once nothing waits. */
  proposedDraft: (org: string, workflowId: string) =>
    request<{ draft: AssistantProposedDraft | null }>(
      inOrg(apiPath`/workflows/${workflowId}/proposal`, org),
    ),
  /** What the model would call the project a first message makes. */
  placeNames: (org: string, text: string, pick: ModelPick | undefined) =>
    request<AssistantPlaceNames>(inOrg('/place-names', org), {
      method: 'POST',
      body: JSON.stringify({
        text,
        ...(pick?.id && { modelId: pick.id }),
        ...(pick?.model && { model: pick.model }),
      }),
    }),
  /** `project` keeps to the workflows in it. */
  recent: async (org: string, project?: string) => {
    const only = project ? `&projectSlug=${encodeURIComponent(project)}` : ''
    return (await request<{ data: AssistantRecent[] }>(`${inOrg('/recent', org)}${only}`)).data
  },
  steps: async (org: string, turnId: string) =>
    (await request<{ data: AssistantStep[] }>(inOrg(apiPath`/turns/${turnId}/steps`, org))).data,
  stop: (org: string, id: string) =>
    request<void>(inOrg(apiPath`/chats/${id}/stop`, org), { method: 'POST' }),
  confirm: (org: string, actionId: string) =>
    request<AssistantAction>(inOrg(apiPath`/actions/${actionId}/confirm`, org), {
      method: 'POST',
    }),
  cancel: (org: string, actionId: string) =>
    request<void>(inOrg(apiPath`/actions/${actionId}/cancel`, org), { method: 'POST' }),
  setUndone: (org: string, undo: { id: string; workflowId: string }, undone: boolean) =>
    request<void>(inOrg(apiPath`/undo/${undo.id}`, org), {
      method: 'PUT',
      body: JSON.stringify({ undone, workflowId: undo.workflowId }),
    }),

  /** An extension's own model; an organization's comes with its settings. */
  model: (home: ModelHome) =>
    request<{ model: AssistantSwitchedModel | null }>(`${home.path}/model${home.query}`),
  providers: (home: ModelHome) =>
    request<{ data: AssistantProviderOption[] }>(`${home.path}/providers${home.query}`),
  /** `id` is of the one edited, where there can be several; a new one there answers its own. */
  saveModel: (home: ModelHome, input: ModelInput, id?: string) =>
    request<{ id: string } | undefined>(modelPath(home, id), {
      method: home.several && !id ? 'POST' : 'PUT',
      body: JSON.stringify(input),
    }),
  setModelOff: (org: string, id: string, off: boolean) =>
    request<void>(inOrg(apiPath`/settings/models/${id}/off`, org), {
      method: 'PUT',
      body: JSON.stringify({ off }),
    }),
  /** Turns off the one model of a home that has no several. */
  setOnlyModelOff: (home: ModelHome, off: boolean) =>
    request<void>(`${home.path}/model/off${home.query}`, {
      method: 'PUT',
      body: JSON.stringify({ off }),
    }),
  removeModel: (home: ModelHome, opened: string, id?: string) =>
    request<void>(modelPath(home, id), {
      method: 'DELETE',
      body: JSON.stringify({ opened }),
    }),
}
