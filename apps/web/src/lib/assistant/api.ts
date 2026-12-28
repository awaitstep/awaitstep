import type {
  AssistantModel,
  AssistantProviderOption,
  AssistantSettings,
  AssistantStatus,
} from '@awaitstep/ir'
import { request } from '../api-client'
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

// The Assistant's requests: its status and settings.
export const assistantApi = {
  status: (org: string) => request<AssistantStatus>(inOrg('/status', org)),
  settings: (org: string) => request<AssistantSettings>(inOrg('/settings', org)),
  setOff: (org: string, off: boolean) =>
    request<void>(inOrg('/settings/off', org), { method: 'PUT', body: JSON.stringify({ off }) }),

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
