import { useEffect, useMemo } from 'react'
import { useMonaco } from './runtime'
import { useShallow } from 'zustand/react/shallow'
import { useWorkflowStore } from '../../stores/workflow-store'
import { useIrNodes } from '../../hooks/use-ir-nodes'
import { useNodeRegistry } from '../../contexts/node-registry-context'
import { buildWorkflowContextDts, setWorkflowTypeContext } from './context-dts'
import {
  clearProviderTypePack,
  providerTypeHintFromBindings,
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
  const { kind, workflowEnvVars, runtimeResources } = useWorkflowStore(
    useShallow((s) => ({
      kind: s.kind,
      workflowEnvVars: s.workflowEnvVars,
      runtimeResources: s.runtimeResources,
    })),
  )
  // Position-only updates keep this list, so a drag never rebuilds the d.ts.
  const irNodes = useIrNodes()
  const { registry } = useNodeRegistry()

  const providerTypes = useMemo(
    () =>
      providerTypeHintFromSources(
        irNodes.flatMap((node) =>
          Object.values(node.data).flatMap((value) => (typeof value === 'string' ? [value] : [])),
        ),
      ) ?? providerTypeHintFromBindings(runtimeResources),
    [irNodes, runtimeResources],
  )

  const dts = useMemo(
    () =>
      buildWorkflowContextDts({
        kind: kind === 'script' ? 'script' : 'workflow',
        nodes: irNodes.map((n) => ({ id: n.id, name: n.name, type: n.type })),
        envVarNames: workflowEnvVars.map((v) => v.name),
        bindings: runtimeResources,
        providerTypes,
        resolveDefinition: (nodeType) => registry.get(nodeType),
      }),
    [kind, irNodes, workflowEnvVars, runtimeResources, providerTypes, registry],
  )

  useEffect(() => {
    if (!monaco) return
    const owner = 'canvas'
    setProviderTypePackFor(owner, monaco, providerTypes)
    setWorkflowTypeContext(monaco, dts)
    return () => clearProviderTypePack(owner, monaco)
  }, [monaco, dts, providerTypes])
}
