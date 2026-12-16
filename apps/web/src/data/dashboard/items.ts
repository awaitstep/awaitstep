import type { MoveTargets } from '@awaitstep/ir'
import {
  keepPreviousData,
  useInfiniteQuery,
  useMutation,
  useQuery,
  useQueryClient,
} from '@tanstack/react-query'
import { defineToast } from '../../lib/action-toast'
import { dashboardApi } from '../../lib/dashboard-api'
import { itemPageKey } from '../../lib/workflows/item-page-cache'
import { parseImportFile } from '../../lib/workflows/import-file'
import type {
  CreatedItem,
  ImportItemInput,
  ItemFilter,
  ItemKind,
  MoveItemsInput,
  NewItemInput,
  WorkspaceItemPages,
} from '../../types/dashboard/items'
import type { ScopeSlugs } from '../../types/dashboard/scope'
import { toWorkspaceItem } from './api/runs'
import { toSharedItem, toSharedWithItem } from './api/sharing'
import { dashKeys, invalidateAll } from './keys'
import { useProjectId } from './projects'
import { useWorkspaceId } from './workspaces'

type WorkspaceSlugs = Required<ScopeSlugs>

const NO_ITEMS: Record<ItemFilter, number> = { all: 0, deployed: 0, draft: 0, failing: 0 }

// Two columns of cards under the list.
const SHARED_PAGE = 12

const UNTITLED: Record<ItemKind, string> = {
  workflow: 'Untitled workflow',
  script: 'Untitled function',
}

/** A workspace's own workflows (`'workflow'`) or functions (`'script'`), a page at a time. */
export function useWorkspaceItems(slugs: WorkspaceSlugs, kind: ItemKind, filter: ItemFilter) {
  const workspaceId = useWorkspaceId(slugs)
  return useInfiniteQuery({
    queryKey: dashKeys.itemsOf(slugs, kind, filter),
    queryFn: ({ pageParam }) =>
      dashboardApi.listWorkspaceItems(workspaceId!, { kind, filter, cursor: pageParam }),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (last) => last.nextCursor ?? undefined,
    enabled: workspaceId !== null,
    // The list stays while another filter loads.
    placeholderData: keepPreviousData,
    select: (data): WorkspaceItemPages => ({
      items: data.pages.flatMap((page) => page.data.map((row) => toWorkspaceItem(row, kind))),
      counts: data.pages[0]?.counts ?? NO_ITEMS,
      empty: data.pages[0]?.empty ?? false,
    }),
  })
}

/** "Shared with Sales": the project's other workspaces' shared items, of both kinds, a page at a time. */
export function useSharedWithWorkspace(slugs: WorkspaceSlugs) {
  const workspaceId = useWorkspaceId(slugs)
  return useInfiniteQuery({
    queryKey: dashKeys.sharedWith(slugs),
    queryFn: ({ pageParam }) =>
      dashboardApi.listSharedWith(workspaceId!, { cursor: pageParam, limit: SHARED_PAGE }),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (last) => last.nextCursor ?? undefined,
    enabled: workspaceId !== null,
    select: (data) => data.pages.flatMap((page) => page.data.map(toSharedWithItem)),
  })
}

/** Project settings → Workflows & functions, a page at a time. */
export function useProjectShared(org: string, project: string) {
  const projectId = useProjectId(org, project)
  return useInfiniteQuery({
    queryKey: dashKeys.projectShared(org, project),
    queryFn: ({ pageParam }) =>
      dashboardApi.listProjectShared(org, projectId!, { cursor: pageParam }),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (last) => last.nextCursor ?? undefined,
    enabled: projectId !== null,
    select: (data) => data.pages.flatMap((page) => page.data.map(toSharedItem)),
  })
}

/** What sharing or moving changes: lists, shares, runs, and the counts on cards and scope. */
function itemKeys(slugs: WorkspaceSlugs) {
  return [
    dashKeys.items(slugs.org, slugs.project),
    dashKeys.shared(slugs.org, slugs.project),
    dashKeys.runs(slugs.org, slugs.project),
    dashKeys.inProject('workspaces', slugs.org, slugs.project),
    dashKeys.projects(slugs.org),
    dashKeys.homeSummary(slugs.org),
    dashKeys.setup(slugs.org, slugs.project),
    dashKeys.scope(),
  ]
}

/** Shares or unshares one item in `slugs`' workspace, on either source. */
function useShareWrite() {
  return async (slugs: WorkspaceSlugs, itemId: string, shared: boolean): Promise<void> => {
    await dashboardApi.setWorkflowShared(slugs, itemId, shared)
  }
}

/** The row's "Shared to project" switch. Turning it off asks first, and never refuses. */
export function useSetShared(slugs: WorkspaceSlugs) {
  const write = useShareWrite()
  const client = useQueryClient()
  return useMutation({
    meta: {
      toast: defineToast<{ itemId: string; shared: boolean }>({
        success: (v) => (v.shared ? 'Shared to the project' : 'Unshared'),
        error: (v) => (v.shared ? 'Couldn’t share it' : 'Couldn’t unshare it'),
      }),
    },
    mutationFn: ({ itemId, shared }: { itemId: string; shared: boolean }) =>
      write(slugs, itemId, shared),
    onSuccess: () => invalidateAll(client, itemKeys(slugs)),
  })
}

/**
 * Who unsharing it breaks: read as Unshare is pressed, never with the list.
 * The dashboard's own shape, so no item page's cache carries it.
 */
export function unshareImpactQuery(slugs: WorkspaceSlugs, workflowId: string) {
  return {
    queryKey: dashKeys.unshareImpact(slugs, workflowId),
    queryFn: () => dashboardApi.getUnshareImpact(slugs, workflowId),
    staleTime: 0,
  }
}

/** Project settings → Workflows & functions: Unshare on any workspace's item, as its own workspace would. */
export function useUnshareItem(org: string, project: string) {
  const write = useShareWrite()
  const client = useQueryClient()
  return useMutation({
    meta: { toast: { success: 'Unshared', error: 'Couldn’t unshare it' } },
    mutationFn: ({ workspace, itemId }: { workspace: string; itemId: string }) =>
      write({ org, project, workspace }, itemId, false),
    onSuccess: (_result, { workspace }) =>
      invalidateAll(client, itemKeys({ org, project, workspace })),
  })
}

function movedLine(moved: number): string {
  if (moved === 0) return 'No workflows moved'
  return moved === 1 ? 'Workflow moved' : `${moved} workflows moved`
}

/** Where this workspace's workflows can be moved. */
export function useMoveTargets(slugs: WorkspaceSlugs) {
  const workspaceId = useWorkspaceId(slugs)
  return useQuery({
    queryKey: dashKeys.moveTargets(slugs),
    queryFn: (): Promise<MoveTargets> => dashboardApi.getMoveTargets(workspaceId!),
    enabled: workspaceId !== null,
  })
}

/** What can be moved out of this workspace, a page at a time. */
export function useMoveItems(slugs: WorkspaceSlugs) {
  const workspaceId = useWorkspaceId(slugs)
  return useInfiniteQuery({
    queryKey: dashKeys.moveItems(slugs),
    queryFn: ({ pageParam }) => dashboardApi.listMoveItems(workspaceId!, { cursor: pageParam }),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (last) => last.nextCursor ?? undefined,
    enabled: workspaceId !== null,
    select: (data) => ({
      items: data.pages.flatMap((page) => page.data),
      total: data.pages[0]?.total ?? 0,
    }),
  })
}

/** Move workflows: sends items (and their runs) to another workspace in the project. */
export function useMoveWorkflows(slugs: WorkspaceSlugs) {
  const client = useQueryClient()
  const workspaceId = useWorkspaceId(slugs)
  return useMutation({
    meta: {
      toast: defineToast<MoveItemsInput, { moved: number }>({
        success: (_, data) => movedLine(data.moved),
        error: 'Couldn’t move the workflows',
      }),
    },
    mutationFn: async (input: MoveItemsInput): Promise<{ moved: number }> => {
      if (!workspaceId) throw new Error('The workspace has not loaded yet')
      const result = await dashboardApi.moveWorkflows(workspaceId, {
        workflowIds: input.itemIds,
        targetWorkspaceId: input.to,
      })
      return { moved: result.moved.length }
    },
    onSuccess: (_, input) => {
      // Marked only: an open item page goes to its new address before reading again.
      for (const id of input.itemIds) {
        void client.invalidateQueries({ queryKey: itemPageKey(id), refetchType: 'none' })
      }
      return invalidateAll(client, itemKeys(slugs))
    },
  })
}

interface CreateItemOptions {
  /**
   * Runs once it exists, before the lists refetch. It runs even if the
   * button that asked has gone: the refetch can end the empty state it sat in.
   */
  onCreated?: (item: CreatedItem) => void
}

/** New workflow / New function: adds a draft at the top of its list. */
export function useCreateItem(slugs: WorkspaceSlugs, { onCreated }: CreateItemOptions = {}) {
  const client = useQueryClient()
  return useMutation({
    meta: {
      toast: defineToast<NewItemInput>({
        success: (v) => (v.kind === 'script' ? 'Function created' : 'Workflow created'),
        error: (v) => `Couldn’t create the ${v.kind === 'script' ? 'function' : 'workflow'}`,
      }),
    },
    mutationFn: (input: NewItemInput): Promise<CreatedItem> =>
      dashboardApi
        .createWorkflow(slugs, {
          name: input.name?.trim() || UNTITLED[input.kind],
          description: input.description?.trim() || undefined,
          kind: input.kind,
        })
        .then(createdItem),
    onSuccess: (item) => {
      onCreated?.(item)
      return invalidateAll(client, itemKeys(slugs))
    },
  })
}

function createdItem(row: Awaited<ReturnType<typeof dashboardApi.createWorkflow>>): CreatedItem {
  return { id: row.id, name: row.name, kind: row.kind ?? 'workflow' }
}

/**
 * Import: an exported workflow or function file becomes an item in this
 * workspace, its graph saved as the first version. A file that isn't a valid
 * export, or is of another kind than the one chosen, is refused before
 * anything is created; if the version can't be saved, the empty item is
 * removed again (best effort). `onImported` runs from the hook, so it still
 * fires when the dialog has gone.
 */
export function useImportItem(
  slugs: WorkspaceSlugs,
  { onImported }: { onImported?: (item: CreatedItem) => void } = {},
) {
  const client = useQueryClient()
  return useMutation({
    meta: { toast: { success: 'Imported', error: 'Couldn’t import the file' } },
    mutationFn: async (input: ImportItemInput): Promise<CreatedItem> => {
      const file = parseImportFile(input.content, input.fileName, input.kind)
      const row = await dashboardApi.createWorkflow(slugs, {
        name: file.name,
        description: file.description,
        kind: file.kind,
      })
      try {
        await dashboardApi.createVersion(slugs, row.id, file.ir)
      } catch (error) {
        await dashboardApi.deleteWorkflow(slugs, row.id).catch(() => undefined)
        throw error
      }
      return createdItem(row)
    },
    onSuccess: (item) => {
      onImported?.(item)
      return invalidateAll(client, itemKeys(slugs))
    },
  })
}
