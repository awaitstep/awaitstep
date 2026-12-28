import type { QueryClient } from '@tanstack/react-query'
import type { ItemHead } from '@awaitstep/ir'
import { isWorkspaceOverviewKey } from '../../data/dashboard/keys'

/** Every item's page, for a change that may reach any of them (an account, a Library item). */
export const ITEM_PAGES_KEY = ['dash', 'item'] as const

/**
 * The bindings the provider's own file declares. It changes only when project files are written, so it
 * sits outside the item's page key and the file actions refresh it themselves.
 */
export function profileBindingsKey(workflowId: string) {
  return ['profile-bindings', workflowId] as const
}

/** All an item's own page has read: its head and each tab's section. */
export function itemPageKey(workflowId: string) {
  return [...ITEM_PAGES_KEY, workflowId] as const
}

export const itemPageKeys = {
  head: (id: string) => [...itemPageKey(id), 'head'] as const,
  overview: (id: string) => [...itemPageKey(id), 'overview'] as const,
  versions: (id: string) => [...itemPageKey(id), 'versions'] as const,
  /** Both lists; All and Failed are each under it. */
  runs: (id: string) => [...itemPageKey(id), 'runs'] as const,
  runStatuses: (id: string, runIds: readonly string[]) =>
    [...itemPageKey(id), 'run-statuses', runIds] as const,
  deployments: (id: string) => [...itemPageKey(id), 'deployments'] as const,
  // By status too: a row that moved on is read again.
  deployment: (id: string, deploymentId: string, status: string) =>
    [...itemPageKey(id), 'deployment', deploymentId, status] as const,
  live: (id: string) => [...itemPageKey(id), 'live'] as const,
  place: (id: string) => [...itemPageKey(id), 'place'] as const,
  deploy: (id: string, versionId?: string) =>
    [...itemPageKey(id), 'deploy', versionId ?? null] as const,
  deployAccounts: (id: string) => [...itemPageKey(id), 'deploy-accounts'] as const,
  /** Every account's; each account's is under it. */
  deploySettings: (id: string) => [...itemPageKey(id), 'deploy-settings'] as const,
  /** The running deploy on the Deploy page; null while none is in flight. */
  deployInFlight: (id: string) => [...itemPageKey(id), 'deploy-in-flight'] as const,
  runTargets: (id: string) => [...itemPageKey(id), 'run-targets'] as const,
  callTargets: (id: string) => [...itemPageKey(id), 'call-targets'] as const,
  /** A call node's picker list, by the kind its node calls. */
  callOptions: (id: string, kind: string) => [...itemPageKey(id), 'call-options', kind] as const,
  /** The target a call node picked, for its closed picker. */
  callPicked: (id: string, kind: string, target: string) =>
    [...itemPageKey(id), 'call-picked', kind, target] as const,
  /** What a call node's picked target takes, for its inputs form. */
  callInputs: (id: string, kind: string, target: string) =>
    [...itemPageKey(id), 'call-inputs', kind, target] as const,
  bindings: (id: string) => [...itemPageKey(id), 'bindings'] as const,
  testStart: (id: string) => [...itemPageKey(id), 'test-start'] as const,
  envVars: (id: string) => [...itemPageKey(id), 'env-vars'] as const,
  removal: (id: string) => [...itemPageKey(id), 'removal'] as const,
}

/** Any item's Overview: the section that says which Library items it runs behind. */
export function isItemOverview(key: readonly unknown[]): boolean {
  const [dash, item, , section] = key
  return dash === ITEM_PAGES_KEY[0] && item === ITEM_PAGES_KEY[1] && section === 'overview'
}

/**
 * The head outlives its tabs, so switching never reads it again. A tab whose
 * answer carries another stamp has it read again, and the other tabs when next
 * opened. One already being read is left to land.
 */
export function refreshMovedHead(client: QueryClient, workflowId: string, stamp: string): void {
  const state = client.getQueryState<ItemHead>(itemPageKeys.head(workflowId))
  if (!state?.data || state.data.stamp === stamp || state.fetchStatus === 'fetching') return
  void client.invalidateQueries({ queryKey: itemPageKey(workflowId), refetchType: 'none' })
  void client.invalidateQueries({ queryKey: itemPageKeys.head(workflowId) })
}

/**
 * A run in the list moved on: the lists are read again. A read already under
 * way is left to land, or a list slower than the poll would never arrive.
 */
export function refreshMovedRuns(client: QueryClient, workflowId: string): void {
  const options = { cancelRefetch: false }
  void client.invalidateQueries({ queryKey: itemPageKeys.runs(workflowId) }, options)
  void client.invalidateQueries({ queryKey: itemPageKeys.overview(workflowId) }, options)
  // Its Needs attention and Recent runs show the same runs.
  void client.invalidateQueries({ predicate: (q) => isWorkspaceOverviewKey(q.queryKey) }, options)
}
