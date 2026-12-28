import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { upstreamToast, type ActionToast } from '../../lib/action-toast'
import { dashboardApi } from '../../lib/dashboard-api'
import { toOrgNode } from './api/nodes'
import { dashKeys, invalidateAll } from './keys'
import { pagedList } from './paged-list'

/** Resources › Nodes' filter bar; a registry the instance can't reach is a `503`. */
export function useMarketplaceFilters(org: string, { enabled = true }: { enabled?: boolean } = {}) {
  return useQuery({
    queryKey: dashKeys.orgNodes(org, 'filters'),
    queryFn: () => dashboardApi.getMarketplaceFilters(org),
    enabled,
  })
}

/** One card section (Installed or Available) under the filters, a page at a time. */
export function useMarketplaceNodes(
  org: string,
  section: 'installed' | 'available',
  filter: { category?: string; q?: string },
  { enabled = true }: { enabled?: boolean } = {},
) {
  return useInfiniteQuery(
    pagedList({
      queryKey: [...dashKeys.orgNodes(org, section), filter.category ?? '', filter.q ?? ''],
      fetchPage: (cursor) => dashboardApi.listMarketplaceNodes(org, section, filter, cursor),
      toItem: toOrgNode,
      enabled,
    }),
  )
}

/** Resources' two tab pills, without opening either tab. */
export function useResourceCounts(org: string) {
  return useQuery({
    queryKey: dashKeys.resourceCounts(org),
    queryFn: async (): Promise<{ installedNodes: number; variables: number }> => {
      return dashboardApi.getResourceCounts(org)
    },
  })
}

type NodeChange = 'installNode' | 'uninstallNode' | 'updateNode'

const API_CHANGE = {
  installNode: 'install',
  uninstallNode: 'uninstall',
  updateNode: 'update',
} as const

const NODE_TOAST: Record<NodeChange, ActionToast> = {
  installNode: {
    success: 'Node installed',
    error: upstreamToast('Couldn’t install the node'),
  },
  uninstallNode: { success: 'Node uninstalled', error: 'Couldn’t uninstall the node' },
  updateNode: { success: 'Node updated', error: upstreamToast('Couldn’t update the node') },
}

function useNodeChange(org: string, change: NodeChange) {
  const client = useQueryClient()
  return useMutation({
    meta: { toast: NODE_TOAST[change] },
    mutationFn: async (nodeId: string) => {
      await dashboardApi.changeNode(org, API_CHANGE[change], nodeId)
    },
    // The canvas palette reads its definitions each time the editor opens: nothing to refresh here.
    onSuccess: () => invalidateAll(client, [dashKeys.orgNodes(org), dashKeys.resourceCounts(org)]),
  })
}

export function useInstallNode(org: string) {
  return useNodeChange(org, 'installNode')
}

export function useUninstallNode(org: string) {
  return useNodeChange(org, 'uninstallNode')
}

export function useUpdateNode(org: string) {
  return useNodeChange(org, 'updateNode')
}
