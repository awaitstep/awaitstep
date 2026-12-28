import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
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
    // The side menu has it, or not.
    onSuccess: () =>
      Promise.all([refresh(), client.invalidateQueries({ queryKey: dashKeys.rail(org) })]),
  })
}

export function useSaveModel(home: ModelHome) {
  return useMutation({
    meta: { toast: { success: 'Model connected', error: 'Couldn’t connect the model' } },
    mutationFn: (input: ModelInput) => assistantApi.saveModel(home, input),
    onSuccess: useRefreshAssistant(home.key),
  })
}

export function useRemoveModel(home: ModelHome) {
  return useMutation({
    meta: { toast: { success: 'Model removed', error: 'Couldn’t remove the model' } },
    mutationFn: (opened: string) => assistantApi.removeModel(home, opened),
    onSuccess: useRefreshAssistant(home.key),
  })
}
