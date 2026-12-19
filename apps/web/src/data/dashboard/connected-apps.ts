import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { dashboardApi } from '../../lib/dashboard-api'
import { dashKeys, invalidateAll } from './keys'

/** The agent apps the person connected, in every organization (`AccountApps`). */
export function useConnectedApps() {
  return useQuery({
    queryKey: dashKeys.connectedApps(),
    queryFn: () => dashboardApi.listConnectedApps().then((res) => res.data),
  })
}

/** A disconnected app also leaves the keys tables it was listed in, and their counts. */
const AFFECTED = [
  dashKeys.connectedApps(),
  ['dash', 'keys'],
  ['dash', 'orgKeys'],
  ['dash', 'setup'],
  ['dash', 'settings-counts'],
]

function useRevokeApp(success: string, error: string) {
  const client = useQueryClient()
  return useMutation({
    meta: { toast: { success, error } },
    mutationFn: async (id: string) => {
      await dashboardApi.disconnectApps(id)
    },
    onSuccess: () => invalidateAll(client, AFFECTED),
  })
}

export function useDisconnectApp() {
  return useRevokeApp('App disconnected', 'Couldn’t disconnect that app')
}

/** Remove, for an app whose access already ran out: the same revoke, in its own words. */
export function useRemoveApp() {
  return useRevokeApp('App removed', 'Couldn’t remove that app')
}

export function useDisconnectAllApps() {
  const client = useQueryClient()
  return useMutation({
    meta: { toast: { success: 'Apps disconnected', error: 'Couldn’t disconnect your apps' } },
    mutationFn: async () => {
      await dashboardApi.disconnectApps()
    },
    onSuccess: () => invalidateAll(client, AFFECTED),
  })
}
