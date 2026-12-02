import { createContext, useCallback, useContext, useMemo, type ReactNode } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { NodeRegistry, bundledNodeDefinitions, isBuiltinNodeType } from '@awaitstep/ir'
import type { ItemCustomNode, ItemNodes } from '@awaitstep/ir'
import { EDITOR_NODES_KEY } from '../lib/workflows/editor-node-keys'
import { useWorkflowStore } from '../stores/workflow-store'
import { useApiReady, useQueries } from './api-client-context'

function createDefaultRegistry(): NodeRegistry {
  const registry = new NodeRegistry()
  for (const def of bundledNodeDefinitions) {
    registry.register(def)
  }
  return registry
}

/** Where a placed `custom:<itemId>` node comes from: its Library item and version. */
export type CustomNodeSource = Omit<ItemCustomNode, 'definition'>

interface NodeRegistryContextValue {
  registry: NodeRegistry
  /** The workflow's published custom nodes by node type; empty outside a workflow. */
  customNodes: ReadonlyMap<string, CustomNodeSource>
  /**
   * Whether the custom nodes are known: only once `ready` may a node missing
   * from the registry be called unavailable. `ready` outside a workflow.
   */
  customNodesStatus: CustomNodesStatus
  /** The workflow the registry was built for, when there is one. */
  workflowId?: string
  refresh: () => void
}

export type CustomNodesStatus = 'loading' | 'ready' | 'error'

const NO_CUSTOM_NODES: ReadonlyMap<string, CustomNodeSource> = new Map()

const NodeRegistryContext = createContext<NodeRegistryContextValue>({
  registry: createDefaultRegistry(),
  customNodes: NO_CUSTOM_NODES,
  customNodesStatus: 'ready',
  refresh: () => {},
})

interface NodeRegistryProviderProps {
  /** The workflow whose installed and Library nodes join the registry. */
  workflowId?: string
  /** The `?version=` shown, whose placed nodes are read. */
  versionParam?: string
  /** Read the nodes the graph places; the rest when a list of them opens. */
  placedOnly?: boolean
  /** The nodes a graph places, read by whoever shows it: with these, nothing is fetched here. */
  given?: ItemNodes
  children: ReactNode
}

export function NodeRegistryProvider({
  workflowId,
  versionParam,
  placedOnly = false,
  given,
  children,
}: NodeRegistryProviderProps) {
  const queries = useQueries()
  const ready = useApiReady()
  const asked = ready && !!workflowId && !given
  const placedQuery = useQuery({
    ...queries.itemPage.placedNodes(workflowId ?? '', versionParam),
    enabled: asked && placedOnly,
  })
  const placed = placedQuery.data
  // A type on the canvas the placed read knows nothing of: pasted in, or from
  // an import. The whole list says what it is.
  const strayType = useWorkflowStore((s) =>
    placedOnly && placed !== undefined && s.workflowId === workflowId
      ? s.nodes.some(
          ({ data }) =>
            !isBuiltinNodeType(data.irNode.type) && !placed.types.includes(data.irNode.type),
        )
      : false,
  )
  // Read by the palette and the add lists as they open (`useNodeCatalogue`);
  // what they read joins the registry, so a node picked there has a definition.
  const offeredQuery = useQuery({
    ...queries.itemPage.nodes(workflowId ?? ''),
    enabled: asked && (!placedOnly || strayType),
  })
  const offered = offeredQuery.data

  const registry = useMemo(() => {
    const merged = createDefaultRegistry()
    for (const nodes of [given, placed, offered]) {
      for (const def of nodes?.nodes ?? []) merged.register(def)
    }
    for (const nodes of [given, placed, offered]) {
      for (const entry of nodes?.custom ?? []) merged.register(entry.definition)
    }
    return merged
  }, [given, placed, offered])

  const customNodes = useMemo<ReadonlyMap<string, CustomNodeSource>>(() => {
    const entries = [
      ...(given?.custom ?? []),
      ...(placed?.custom ?? []),
      ...(offered?.custom ?? []),
    ]
    return entries.length === 0
      ? NO_CUSTOM_NODES
      : new Map(entries.map(({ definition, ...source }) => [definition.id, source] as const))
  }, [given, placed, offered])

  // A failed refetch keeps the list it had; only a list never loaded is unknown.
  const deciding = !placedOnly || strayType ? offeredQuery : placedQuery
  const customNodesStatus: CustomNodesStatus =
    !workflowId || given
      ? 'ready'
      : deciding.data !== undefined
        ? 'ready'
        : deciding.isError
          ? 'error'
          : 'loading'

  const queryClient = useQueryClient()
  const refresh = useCallback(() => {
    if (!workflowId) return
    void queryClient.invalidateQueries({ queryKey: [EDITOR_NODES_KEY, workflowId] })
  }, [queryClient, workflowId])

  const value = useMemo(
    () => ({
      registry,
      customNodes,
      customNodesStatus,
      refresh,
      ...(workflowId && { workflowId }),
    }),
    [registry, customNodes, customNodesStatus, refresh, workflowId],
  )

  return <NodeRegistryContext.Provider value={value}>{children}</NodeRegistryContext.Provider>
}

export function useNodeRegistry(): NodeRegistryContextValue {
  return useContext(NodeRegistryContext)
}

/** Reads every node the workflow may add, while a list offering them is open. */
export function useNodeCatalogue({ enabled = true }: { enabled?: boolean } = {}): {
  isLoading: boolean
} {
  const { workflowId } = useNodeRegistry()
  const queries = useQueries()
  const ready = useApiReady()
  const { isLoading } = useQuery({
    ...queries.itemPage.nodes(workflowId ?? ''),
    enabled: enabled && ready && !!workflowId,
  })
  return { isLoading }
}
