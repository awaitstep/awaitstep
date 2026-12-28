import type {
  AssistantAction,
  AssistantChat,
  AssistantChatItem,
  AssistantModel,
  AssistantProviderOption,
  AssistantSettings,
  AssistantStatus,
} from '@awaitstep/ir'
import { request } from '../api-client'
import { apiPath } from '../api-path'
import type { ModelHome } from './model-home'

/** A model as the dialog sends it; no key keeps the saved one. */
export interface ModelInput {
  provider: string
  model?: string
  address?: string
  key?: string
  /** The revision the dialog was opened on; null for a first model. */
  opened: string | null
}

const inOrg = (path: string, org: string) => `/assistant${path}?org=${encodeURIComponent(org)}`

// The Assistant's requests, but for a message (`send-message.ts`).
export const assistantApi = {
  status: (org: string) => request<AssistantStatus>(inOrg('/status', org)),
  settings: (org: string) => request<AssistantSettings>(inOrg('/settings', org)),
  setOff: (org: string, off: boolean) =>
    request<void>(inOrg('/settings/off', org), { method: 'PUT', body: JSON.stringify({ off }) }),

  chats: (org: string) => request<{ data: AssistantChatItem[] }>(inOrg('/chats', org)),
  chat: (org: string, id: string) => request<AssistantChat>(inOrg(apiPath`/chats/${id}`, org)),
  deleteChat: (org: string, id: string) =>
    request<void>(inOrg(apiPath`/chats/${id}`, org), { method: 'DELETE' }),
  chatAbout: (org: string, workflowId: string) =>
    request<{ chatId: string | null }>(inOrg(apiPath`/workflows/${workflowId}/chat`, org)),
  stop: (org: string, id: string) =>
    request<void>(inOrg(apiPath`/chats/${id}/stop`, org), { method: 'POST' }),
  confirm: (org: string, actionId: string) =>
    request<AssistantAction>(inOrg(apiPath`/actions/${actionId}/confirm`, org), {
      method: 'POST',
    }),
  cancel: (org: string, actionId: string) =>
    request<void>(inOrg(apiPath`/actions/${actionId}/cancel`, org), { method: 'POST' }),
  setUndone: (org: string, undoId: string, undone: boolean) =>
    request<void>(inOrg(apiPath`/undo/${undoId}`, org), {
      method: 'PUT',
      body: JSON.stringify({ undone }),
    }),

  /** An extension's own model; an organization's comes with its settings. */
  model: (home: ModelHome) =>
    request<{ model: AssistantModel | null }>(`${home.path}/model${home.query}`),
  providers: (home: ModelHome) =>
    request<{ data: AssistantProviderOption[] }>(`${home.path}/providers${home.query}`),
  saveModel: (home: ModelHome, input: ModelInput) =>
    request<void>(`${home.path}/model${home.query}`, {
      method: 'PUT',
      body: JSON.stringify(input),
    }),
  removeModel: (home: ModelHome, opened: string) =>
    request<void>(`${home.path}/model${home.query}`, {
      method: 'DELETE',
      body: JSON.stringify({ opened }),
    }),
}
