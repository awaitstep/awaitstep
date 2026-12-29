import { useEffect, useMemo } from 'react'
import { useMonaco } from './runtime'
import { useShallow } from 'zustand/react/shallow'
import { stepSourcePath } from '@awaitstep/ir'
import { useIdeStore } from '../../stores/ide-store'
import { useWorkflowStore } from '../../stores/workflow-store'
import { useIrNodes } from '../../hooks/use-ir-nodes'
import { useNodeRegistry } from '../../contexts/node-registry-context'
import { findEntryNodeId } from '../build-ir'
import { bareScopeNames, reassignableScopeNames } from '../step-scope'
import { toApiEnvVars } from '../workflows/env-vars'
import { buildWorkflowContextDts, setWorkflowTypeContext } from './context-dts'
import {
  clearProviderTypePack,
  providerTypeHintFromBindings,
  providerTypeHintFromCallNodes,
  providerTypeHintFromSources,
  setProviderTypePackFor,
} from './provider-types'

/**
 * Keeps Monaco's per-workflow ambient types in sync with the canvas: typed
 * Env, one typed const per node output, runGraph for scripts. Mount once
 * wherever editors live; pushing into Monaco is a genuine external side
 * effect, and setWorkflowTypeContext deduplicates by content.
 */
export function useWorkflowTypeContext(): void {
  const monaco = useMonaco()
  const { kind, nameStyle, workflowEnvVars, runtimeResources } = useWorkflowStore(
    useShallow((s) => ({
      kind: s.kind,
      nameStyle: s.nameStyle,
      workflowEnvVars: s.workflowEnvVars,
      runtimeResources: s.runtimeResources,
    })),
  )
  // Position-only updates keep this list, so a drag never rebuilds the d.ts.
  const irNodes = useIrNodes()
  // The array is replaced when an edge is, never on a drag.
  const edges = useWorkflowStore((s) => s.edges)
  const { registry } = useNodeRegistry()

  // Code's unsaved text of each inline step, in node order: a name typed into
  // one file is in scope for the next before either is saved. Typing in any
  // other file leaves the list shallow-equal.
  const inlineIds = useMemo(
    () => irNodes.filter((n) => n.type === 'step' && n.data.inline === true).map((n) => n.id),
    [irNodes],
  )
  const inlineDrafts = useIdeStore(
    useShallow((s) => inlineIds.map((id) => s.drafts[stepSourcePath(id)]?.source)),
  )

  // What code reads bare beside the node outputs: without these, a loop's
  // item or a catch path's `err` reads as an unknown name in inline code and
  // in a condition, and in a file the error holds the save.
  const drafts = useMemo(
    () => new Map(inlineIds.map((id, at) => [id, inlineDrafts[at]])),
    [inlineIds, inlineDrafts],
  )
  const scopeNames = useMemo(() => {
    const irEdges = edges.map((edge) => ({
      id: edge.id,
      source: edge.source,
      target: edge.target,
      ...(edge.label ? { label: String(edge.label) } : {}),
    }))
    return bareScopeNames(
      { nodes: irNodes, edges: irEdges, entryNodeId: findEntryNodeId(irNodes, irEdges), nameStyle },
      (id) => drafts.get(id),
    )
  }, [irNodes, edges, drafts, nameStyle])
  const reassignableNames = useMemo(
    () => reassignableScopeNames(irNodes, (id) => drafts.get(id)),
    [irNodes, drafts],
  )

  const providerTypes = useMemo(
    () =>
      providerTypeHintFromSources(
        irNodes.flatMap((node) =>
          Object.values(node.data).flatMap((value) => (typeof value === 'string' ? [value] : [])),
        ),
      ) ??
      providerTypeHintFromBindings(runtimeResources) ??
      providerTypeHintFromCallNodes(irNodes),
    [irNodes, runtimeResources],
  )

  const dts = useMemo(
    () =>
      buildWorkflowContextDts({
        kind: kind === 'script' ? 'script' : 'workflow',
        nodes: irNodes.map((n) => ({ id: n.id, name: n.name, type: n.type })),
        nameStyle,
        scopeNames,
        reassignableNames,
        // The names code reads: without the editor's `SECRET_` marker.
        envVarNames: toApiEnvVars(workflowEnvVars).map((v) => v.name),
        bindings: runtimeResources,
        providerTypes,
        resolveDefinition: (nodeType) => registry.get(nodeType),
      }),
    [
      kind,
      nameStyle,
      irNodes,
      scopeNames,
      reassignableNames,
      workflowEnvVars,
      runtimeResources,
      providerTypes,
      registry,
    ],
  )

  useEffect(() => {
    if (!monaco) return
    const owner = 'canvas'
    setProviderTypePackFor(owner, monaco, providerTypes)
    setWorkflowTypeContext(monaco, dts)
    return () => clearProviderTypePack(owner, monaco)
  }, [monaco, dts, providerTypes])
}
