import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import type { AssistantUsageDays } from '@awaitstep/ir'
import { defineToast } from '../../lib/action-toast'
import { assistantApi, type ModelInput } from '../../lib/assistant/api'
import type { ModelHome } from '../../lib/assistant/model-home'
import { dashKeys } from './keys'

/** Settings, the Assistant tab, and the dialog that edits the model. */
export function useAssistantSettings(org: string, { enabled = true } = {}) {
  return useQuery({
    queryKey: dashKeys.assistantPart(org, 'settings'),
    queryFn: () => assistantApi.settings(org),
    enabled,
  })
}

/** What was used, by connection and model. */
export function useModelUsage(org: string, days: AssistantUsageDays) {
  return useQuery({
    queryKey: dashKeys.assistantPart(org, 'usage', 'models', String(days)),
    queryFn: () => assistantApi.modelUsage(org, days),
  })
}

export function useWorkflowUsage(org: string, days: AssistantUsageDays) {
  return useQuery({
    queryKey: dashKeys.assistantPart(org, 'usage', 'workflows', String(days)),
    queryFn: () => assistantApi.workflowUsage(org, days),
  })
}

/** The model of a home that has no settings beside it. */
export function useAssistantModel(home: ModelHome) {
  return useQuery({
    queryKey: dashKeys.assistantPart(home.key, 'model'),
    queryFn: () => assistantApi.model(home).then((res) => res.model),
  })
}

export function useAssistantProviders(home: ModelHome) {
  return useQuery({
    queryKey: dashKeys.assistantPart(home.key, 'providers'),
    queryFn: () => assistantApi.providers(home).then((res) => res.data),
    staleTime: Infinity,
  })
}

function useRefreshAssistant(key: string) {
  const client = useQueryClient()
  return () => client.invalidateQueries({ queryKey: dashKeys.assistant(key) })
}

export function useSetAssistantOff(org: string) {
  const client = useQueryClient()
  const refresh = useRefreshAssistant(org)
  return useMutation({
    meta: { toast: { success: null, error: 'Couldn’t change the Assistant' } },
    mutationFn: (off: boolean) => assistantApi.setOff(org, off),
    // Its button shows, or not.
    onSuccess: () =>
      Promise.all([refresh(), client.invalidateQueries({ queryKey: dashKeys.rail(org) })]),
  })
}

interface ProviderSwitch {
  id: string
  name: string
  off: boolean
}

/** One provider, turned off without losing its key or models. */
export function useSetModelOff(org: string) {
  return useMutation({
    meta: {
      toast: defineToast<ProviderSwitch>({
        success: null,
        error: ({ off, name }) => `Couldn’t turn ${off ? 'off' : 'on'} ${name}`,
      }),
    },
    mutationFn: ({ id, off }: ProviderSwitch) => assistantApi.setModelOff(org, id, off),
    onSuccess: useRefreshAssistant(org),
  })
}

/** The same for a home with one provider. */
export function useSetOnlyModelOff(home: ModelHome) {
  return useMutation({
    meta: {
      toast: defineToast<Omit<ProviderSwitch, 'id'>>({
        success: null,
        error: ({ off, name }) => `Couldn’t turn ${off ? 'off' : 'on'} ${name}`,
      }),
    },
    mutationFn: ({ off }: Omit<ProviderSwitch, 'id'>) => assistantApi.setOnlyModelOff(home, off),
    onSuccess: useRefreshAssistant(home.key),
  })
}

export function useSaveModel(home: ModelHome) {
  return useMutation({
    meta: { toast: { success: 'Model connected', error: 'Couldn’t connect the model' } },
    mutationFn: ({ input, id }: { input: ModelInput; id?: string }) =>
      assistantApi.saveModel(home, input, id),
    onSuccess: useRefreshAssistant(home.key),
  })
}

export function useRemoveModel(home: ModelHome) {
  return useMutation({
    meta: { toast: { success: 'Model removed', error: 'Couldn’t remove the model' } },
    mutationFn: ({ opened, id }: { opened: string; id?: string }) =>
      assistantApi.removeModel(home, opened, id),
    onSuccess: useRefreshAssistant(home.key),
  })
}
