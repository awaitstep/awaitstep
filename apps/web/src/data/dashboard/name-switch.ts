import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import type { NameSwitchDone } from '@awaitstep/ir'
import { dashboardApi } from '../../lib/dashboard-api'
import { itemPageKey } from '../../lib/workflows/item-page-cache'
import type { ScopeSlugs } from '../../types/dashboard/scope'
import { dashKeys } from './keys'

type WorkspaceSlugs = Required<ScopeSlugs>

/**
 * Whether this workflow is offered lowercase names in code. Read by whoever
 * shows the offer, and only when they may edit: the line above the editor, or
 * the workflow's menu as it opens.
 */
export function useNameSwitchOffer(slugs: WorkspaceSlugs, workflowId: string, enabled: boolean) {
  return useQuery({
    queryKey: dashKeys.nameSwitch(slugs, workflowId, 'offer'),
    queryFn: () => dashboardApi.getNameSwitchOffer(slugs, workflowId),
    enabled,
  })
}

/** What the switch would change: read when the dialog opens, never with the page. */
export function useNameSwitchChanges(slugs: WorkspaceSlugs, workflowId: string, open: boolean) {
  return useQuery({
    queryKey: dashKeys.nameSwitch(slugs, workflowId, 'changes'),
    queryFn: () => dashboardApi.getNameSwitchChanges(slugs, workflowId),
    enabled: open,
    staleTime: 0,
    gcTime: 0,
    retry: false,
  })
}

/** "Keep older names": the offer ends for everyone in the workflow. No version is made. */
export function useKeepOlderNames(slugs: WorkspaceSlugs, workflowId: string) {
  const client = useQueryClient()
  return useMutation({
    mutationFn: () => dashboardApi.keepOlderNames(slugs, workflowId),
    onSuccess: () =>
      client.invalidateQueries({ queryKey: dashKeys.nameSwitch(slugs, workflowId, 'offer') }),
  })
}

/**
 * Saves the workflow with lowercase names in code, as one version. Everything
 * that shows the workflow's graph or code reads it again afterwards.
 */
export function useSwitchNames(slugs: WorkspaceSlugs, workflowId: string) {
  const client = useQueryClient()
  return useMutation<NameSwitchDone, Error, string>({
    mutationFn: (graphHash) => dashboardApi.switchNames(slugs, workflowId, graphHash),
    onSuccess: () =>
      Promise.all([
        client.invalidateQueries({ queryKey: dashKeys.nameSwitch(slugs, workflowId, 'offer') }),
        client.invalidateQueries({ queryKey: ['workflow-full', workflowId] }),
        client.invalidateQueries({ queryKey: ['workflow-source', workflowId] }),
        // The workflow's own page: its versions, and whether it has changes to deploy.
        client.invalidateQueries({ queryKey: itemPageKey(workflowId) }),
      ]),
  })
}
