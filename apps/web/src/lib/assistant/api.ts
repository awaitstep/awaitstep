import type {
  AssistantAction,
  AssistantChat,
  AssistantModel,
  AssistantProviderOption,
  AssistantSettings,
  AssistantStatus,
  AssistantStep,
} from '@awaitstep/ir'
import { request } from '../api-client'
import { apiPath } from '../api-path'
import type { ModelHome } from './model-home'

/** A model as the dialog sends it; no key keeps the saved one. */
export interface ModelInput {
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
  settings: (org: string) => request<AssistantSettings>(inOrg('/settings', org)),
  setOff: (org: string, off: boolean) =>
    request<void>(inOrg('/settings/off', org), { method: 'PUT', body: JSON.stringify({ off }) }),

  chat: (org: string, id: string) => request<AssistantChat>(inOrg(apiPath`/chats/${id}`, org)),
  chatAbout: (org: string, workflowId: string) =>
    request<{ off: boolean; chatId: string | null }>(
      inOrg(apiPath`/workflows/${workflowId}/chat`, org),
    ),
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
    request<{ model: AssistantModel | null }>(`${home.path}/model${home.query}`),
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
  removeModel: (home: ModelHome, opened: string, id?: string) =>
    request<void>(modelPath(home, id), {
      method: 'DELETE',
      body: JSON.stringify({ opened }),
    }),
}
