import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useRouter } from '@tanstack/react-router'
import type { ApiAddInstanceOwner, InstanceSettingsChange } from '@awaitstep/ir'
import { dashboardApi } from '../../lib/dashboard-api'
import { dashKeys } from './keys'

// Instance settings of a self-hosted install. Each tab reads its own: General
// the access rules, Features the switches and the registry (both with the
// owner count the tabs show), Owners the list.

export function useInstanceSettings() {
  return useQuery({
    queryKey: dashKeys.instanceSettings(),
    queryFn: () => dashboardApi.getInstanceSettings(),
  })
}

export function useInstanceFeatures() {
  return useQuery({
    queryKey: dashKeys.instanceFeatures(),
    queryFn: () => dashboardApi.getInstanceFeatures(),
  })
}

export function useInstanceOwners() {
  return useQuery({
    queryKey: dashKeys.instanceOwners(),
    queryFn: () => dashboardApi.listInstanceOwners(),
  })
}

/**
 * Save the General or Features tab, or finish first-run setup. The layout's own copy of
 * the rules (what is switched off, who may create organizations) is read
 * again, so the rest of the app follows at once.
 */
export function useUpdateInstanceSettings(
  toast: { success: string | null } = { success: 'Instance settings saved' },
) {
  const client = useQueryClient()
  const router = useRouter()
  return useMutation({
    meta: { toast: { success: toast.success, error: 'Couldn’t save instance settings' } },
    mutationFn: (change: InstanceSettingsChange) => dashboardApi.updateInstanceSettings(change),
    onSuccess: async () => {
      await Promise.all([
        client.invalidateQueries({ queryKey: dashKeys.instanceSettings() }),
        client.invalidateQueries({ queryKey: dashKeys.instanceFeatures() }),
        router.invalidate(),
      ])
    },
  })
}

function useOwnersChanged() {
  const client = useQueryClient()
  return () =>
    Promise.all([
      client.invalidateQueries({ queryKey: dashKeys.instanceOwners() }),
      client.invalidateQueries({ queryKey: dashKeys.instanceSettings() }),
      client.invalidateQueries({ queryKey: dashKeys.instanceFeatures() }),
    ])
}

export function useAddInstanceOwner() {
  const changed = useOwnersChanged()
  return useMutation({
    meta: { toast: { success: addedLine, error: 'Couldn’t add the owner' } },
    mutationFn: (email: string) => dashboardApi.addInstanceOwner(email),
    onSuccess: changed,
  })
}

function addedLine(_email: unknown, response: unknown): string {
  const data = response as ApiAddInstanceOwner
  if (!('invite' in data)) return 'Owner added'
  return data.emailed ? 'Invite emailed' : 'Invite saved. No email went out: ask them to sign in'
}

export function useRemoveOwnerInvite() {
  const changed = useOwnersChanged()
  return useMutation({
    meta: { toast: { success: 'Invite withdrawn', error: 'Couldn’t withdraw the invite' } },
    mutationFn: (email: string) => dashboardApi.removeInstanceOwnerInvite(email),
    onSuccess: changed,
  })
}

export function useRemoveInstanceOwner() {
  const changed = useOwnersChanged()
  return useMutation({
    meta: { toast: { success: 'Owner removed', error: 'Couldn’t remove the owner' } },
    mutationFn: (userId: string) => dashboardApi.removeInstanceOwner(userId),
    onSuccess: changed,
  })
}
