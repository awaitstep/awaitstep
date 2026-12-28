import { useMemo } from 'react'
import type { ConfigSchemaSource } from '@awaitstep/ir'
import { useShallow } from 'zustand/react/shallow'
import { scopesOnScreen } from '../lib/expressions/graph-scopes'
import { useIrNodes } from './use-ir-nodes'
import { fieldExpressionErrors } from '../lib/expressions/field-errors'
import { useWorkflowStore } from '../stores/workflow-store'

const NONE: Readonly<Record<string, string>> = Object.freeze(Object.create(null))

/**
 * The `{{ … }}` problems in a placed node's field values, by field id, judged
 * against the graph on screen (the canvas's, which Code's Steps view shares):
 * an expression that isn't valid, or reads a step or a name the generated
 * code does not have where the node runs. Empty for a node not in the graph.
 */
export function useNodeExpressionErrors(
  nodeId: string | undefined,
  data: Readonly<Record<string, unknown>>,
  configSchema?: ConfigSchemaSource,
): Readonly<Record<string, string>> {
  const irNodes = useIrNodes()
  const { edges, kind, nameStyle } = useWorkflowStore(
    useShallow((s) => ({ edges: s.edges, kind: s.kind, nameStyle: s.nameStyle })),
  )
  const scopes = useMemo(
    () => scopesOnScreen(irNodes, edges, kind, nameStyle),
    [irNodes, edges, kind, nameStyle],
  )
  const type = nodeId === undefined ? undefined : irNodes.find((node) => node.id === nodeId)?.type
  return useMemo(
    () =>
      type !== undefined
        ? fieldExpressionErrors(data, scopes.scopeOf(nodeId!), configSchema, type)
        : NONE,
    [type, data, scopes, nodeId, configSchema],
  )
}
