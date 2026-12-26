import { infiniteQueryOptions, queryOptions } from '@tanstack/react-query'
import type { ItemDeployInFlight } from '@awaitstep/ir'
import { api, type ApiClient } from './api-client'
import { editorNodeKeys } from './workflows/editor-node-keys'
import { itemPageKeys, profileBindingsKey, refreshMovedHead } from './workflows/item-page-cache'

const infiniteDefaults = {
  initialPageParam: undefined as string | undefined,
  getNextPageParam: (lastPage: { nextCursor: string | null }) => lastPage.nextCursor ?? undefined,
} as const

/** How often the Deploy page reads a running deploy, to re-enable Deploy once it settles. */
const DEPLOY_IN_FLIGHT_REFRESH_MS = 3_000
const DEFAULT_DEPLOY_REFRESH_MS = 10_000

/** The query options for `client`'s calls; a workflow's pages get theirs from `useQueries`. */
export function createQueries(client: ApiClient) {
  return {
    workflows: {
      list: (projectId: string) =>
        infiniteQueryOptions({
          queryKey: ['workflows', projectId] as const,
          queryFn: ({ pageParam }) => client.listWorkflows({ cursor: pageParam }),
          ...infiniteDefaults,
        }),
      full: (workflowId: string, versionId?: string) =>
        queryOptions({
          queryKey: ['workflow-full', workflowId, versionId] as const,
          queryFn: () => client.getWorkflowFull(workflowId, versionId),
          retry: false,
        }),
      source: (workflowId: string, versionId?: string) =>
        queryOptions({
          queryKey: ['workflow-source', workflowId, versionId] as const,
          queryFn: () => client.getWorkflowSource(workflowId, versionId),
          retry: false,
        }),
      /** The Library modules the edited code imports (`slugs` sorted), as the next deploy resolves them. */
      libraryModules: (workflowId: string, slugs: readonly string[]) =>
        queryOptions({
          queryKey: ['workflow-library-modules', workflowId, slugs] as const,
          queryFn: () => client.getWorkflowLibraryModules(workflowId, slugs),
          retry: false,
        }),
      handlerConversion: (workflowId: string) =>
        queryOptions({
          queryKey: ['workflow-handler-conversion', workflowId] as const,
          queryFn: () => client.previewHandlerConversion(workflowId),
          // A dry run over the current file: never serve a stale plan.
          staleTime: 0,
          gcTime: 0,
          retry: false,
        }),
    },

    connections: {
      list: (orgId: string) =>
        infiniteQueryOptions({
          queryKey: ['connections', orgId] as const,
          queryFn: ({ pageParam }) => client.listConnections({ cursor: pageParam }),
          ...infiniteDefaults,
        }),
    },

    projects: {
      list: (orgId: string) =>
        infiniteQueryOptions({
          queryKey: ['projects', orgId] as const,
          queryFn: ({ pageParam }) => client.listProjects({ cursor: pageParam }),
          ...infiniteDefaults,
        }),
    },

    /** A workflow's or function's own page, one read per section. */
    itemPage: {
      head: (workflowId: string) =>
        queryOptions({
          queryKey: itemPageKeys.head(workflowId),
          queryFn: () => client.getItemHead(workflowId),
        }),
      overview: (workflowId: string) =>
        queryOptions({
          queryKey: itemPageKeys.overview(workflowId),
          queryFn: async ({ client: cache }) => {
            const overview = await client.getItemOverview(workflowId)
            refreshMovedHead(cache, workflowId, overview.headStamp)
            return overview
          },
        }),
      versions: (workflowId: string) =>
        infiniteQueryOptions({
          queryKey: itemPageKeys.versions(workflowId),
          queryFn: ({ pageParam }) => client.listItemVersions(workflowId, { cursor: pageParam }),
          ...infiniteDefaults,
        }),
      runs: (workflowId: string, failed = false) =>
        infiniteQueryOptions({
          queryKey: [...itemPageKeys.runs(workflowId), failed ? 'failed' : 'all'] as const,
          queryFn: async ({ client: cache, pageParam }) => {
            const page = await client.listItemRuns(workflowId, { cursor: pageParam, failed })
            if (page.first) refreshMovedHead(cache, workflowId, page.first.headStamp)
            return page
          },
          ...infiniteDefaults,
        }),
      deployments: (workflowId: string) =>
        infiniteQueryOptions({
          queryKey: itemPageKeys.deployments(workflowId),
          queryFn: async ({ client: cache, pageParam }) => {
            const page = await client.listItemDeployments(workflowId, { cursor: pageParam })
            if (page.first) refreshMovedHead(cache, workflowId, page.first.headStamp)
            return page
          },
          ...infiniteDefaults,
        }),
      deployment: (workflowId: string, deployment: { id: string; status: string }) =>
        queryOptions({
          queryKey: itemPageKeys.deployment(workflowId, deployment.id, deployment.status),
          queryFn: () => client.getItemDeployment(workflowId, deployment.id),
        }),
      /** What names it above its page: the breadcrumb, and which workspace it is in. */
      place: (workflowId: string) =>
        queryOptions({
          queryKey: itemPageKeys.place(workflowId),
          queryFn: () => client.getItemPlace(workflowId),
        }),
      deploy: (workflowId: string, versionId?: string) =>
        queryOptions({
          queryKey: itemPageKeys.deploy(workflowId, versionId),
          queryFn: () => client.getItemDeploy(workflowId, versionId),
        }),
      deployAccounts: (workflowId: string) =>
        queryOptions({
          queryKey: itemPageKeys.deployAccounts(workflowId),
          queryFn: () => client.getItemDeployAccounts(workflowId),
        }),
      deploySettings: (workflowId: string, accountId?: string) =>
        queryOptions({
          queryKey: [...itemPageKeys.deploySettings(workflowId), accountId ?? null] as const,
          queryFn: () => client.getItemDeploySettings(workflowId, accountId),
        }),
      /** The running deploy, polled while there is one; refreshed when this tab's own stream ends. */
      deployInFlight: (workflowId: string) =>
        queryOptions({
          queryKey: itemPageKeys.deployInFlight(workflowId),
          queryFn: async ({ client: cache }) => {
            const before = cache.getQueryData<ItemDeployInFlight | null>(
              itemPageKeys.deployInFlight(workflowId),
            )
            const inFlight = await client.getItemDeployInFlight(workflowId)
            // A running deploy just settled (in another tab, or on another
            // machine): the Deployments history is read again.
            if (!inFlight && before) {
              void cache.invalidateQueries({ queryKey: itemPageKeys.deployments(workflowId) })
            }
            return inFlight
          },
          // Poll only while a deploy is running; a settled one re-enables Deploy.
          refetchInterval: (query) =>
            query.state.data ? DEPLOY_IN_FLIGHT_REFRESH_MS : DEFAULT_DEPLOY_REFRESH_MS,
          retry: false,
        }),
      runTargets: (workflowId: string) =>
        queryOptions({
          queryKey: itemPageKeys.runTargets(workflowId),
          queryFn: () => client.listItemRunTargets(workflowId),
        }),
      callTargets: (workflowId: string) =>
        queryOptions({
          queryKey: itemPageKeys.callTargets(workflowId),
          queryFn: () => client.listItemCallTargets(workflowId),
        }),
      callOptions: (workflowId: string, kind: 'workflow' | 'script') =>
        queryOptions({
          queryKey: itemPageKeys.callOptions(workflowId, kind),
          queryFn: () => client.listItemCallOptions(workflowId, kind),
        }),
      callPicked: (workflowId: string, kind: 'workflow' | 'script', target: string) =>
        queryOptions({
          queryKey: itemPageKeys.callPicked(workflowId, kind, target),
          queryFn: () => client.getItemCallPicked(workflowId, kind, target),
        }),
      callInputs: (workflowId: string, kind: 'workflow' | 'script', target: string) =>
        queryOptions({
          queryKey: itemPageKeys.callInputs(workflowId, kind, target),
          queryFn: () => client.getItemCallInputs(workflowId, kind, target),
        }),
      bindings: (workflowId: string) =>
        queryOptions({
          queryKey: itemPageKeys.bindings(workflowId),
          queryFn: () => client.getItemBindings(workflowId),
        }),
      testStart: (workflowId: string) =>
        queryOptions({
          queryKey: itemPageKeys.testStart(workflowId),
          queryFn: () => client.getItemTestStart(workflowId),
        }),
      profileBindings: (workflowId: string) =>
        queryOptions({
          queryKey: profileBindingsKey(workflowId),
          queryFn: () => client.getItemProfileBindings(workflowId),
        }),
      envVars: (workflowId: string) =>
        queryOptions({
          queryKey: itemPageKeys.envVars(workflowId),
          queryFn: () => client.getItemEnvVars(workflowId),
        }),
      // The editor's nodes are always stale, so coming back to the tab reads them
      // again: one published or installed in another tab shows.
      placedNodes: (workflowId: string, versionId?: string) =>
        queryOptions({
          queryKey: editorNodeKeys.placed(workflowId, versionId),
          queryFn: () => client.getItemPlacedNodes(workflowId, versionId),
          staleTime: 0,
          refetchOnWindowFocus: true,
        }),
      /** All the palette and the add lists offer. */
      nodes: (workflowId: string) =>
        queryOptions({
          queryKey: editorNodeKeys.offered(workflowId),
          queryFn: () => client.getItemNodes(workflowId),
          staleTime: 0,
          refetchOnWindowFocus: true,
        }),
      /** `types`: the node types the graph places, sorted. */
      nodeTemplates: (workflowId: string, types: readonly string[]) =>
        queryOptions({
          queryKey: editorNodeKeys.templates(workflowId, types),
          queryFn: () => client.getItemNodeTemplates(workflowId, types),
          staleTime: 0,
          refetchOnWindowFocus: true,
        }),
      // Both are read as their dialog opens, to act on: never a cached answer.
      live: (workflowId: string) =>
        queryOptions({
          queryKey: itemPageKeys.live(workflowId),
          queryFn: () => client.listItemLive(workflowId),
          staleTime: 0,
        }),
      removal: (workflowId: string) =>
        queryOptions({
          queryKey: itemPageKeys.removal(workflowId),
          queryFn: () => client.getItemRemoval(workflowId),
          staleTime: 0,
        }),
    },

    apiKeys: {
      list: (projectId?: string) =>
        infiniteQueryOptions({
          queryKey: ['api-keys', projectId ?? 'all'] as const,
          queryFn: ({ pageParam }) => client.listApiKeys({ cursor: pageParam, projectId }),
          ...infiniteDefaults,
        }),
    },
  }
}

export type Queries = ReturnType<typeof createQueries>

export const queries = createQueries(api)

/** Flatten all pages from an infinite query into a single array */
export function flatPages<T>(data: { pages: { data: T[] }[] } | undefined): T[] {
  return data?.pages.flatMap((p) => p.data) ?? []
}
