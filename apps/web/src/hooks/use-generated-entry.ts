import { useMemo } from 'react'
import { useShallow } from 'zustand/react/shallow'
import type { ScriptIR, WorkflowIR } from '@awaitstep/ir'
import {
  generateUniversalFunctionBundle,
  generateUniversalWorkflowBundle,
  UNIVERSAL_FUNCTION_PATH,
  UNIVERSAL_WORKFLOW_PATH,
} from '@awaitstep/codegen'
import { buildIRFromState } from '../lib/build-ir'
import { splitSecretName } from '../lib/env-var-parser'
import { useWorkflowStore } from '../stores/workflow-store'
import { asFlowNodes, useIrNodes } from './use-ir-nodes'
import { useNodeTemplates } from './use-node-templates'

export interface GeneratedEntry {
  /** The file to show: `awaitstep/workflow.ts` or `awaitstep/function.ts`. */
  path: string | null
  source: string | null
  /** Why generation failed, when the canvas is not yet a valid graph. */
  error: string | null
}

/**
 * The graph module a deploy would build, generated from the canvas as it is
 * now — drafts included, because the preview is for the graph on screen, not
 * the last saved version.
 *
 * The bundle is generated the same way the server's presentation view does,
 * so the file names, imports and step bodies match the code workspace. It is
 * always provider-neutral; provider entries and platform adapters are deploy
 * artifacts. Generation can fail while the canvas is mid-edit (a branch with no arms, a
 * step with bad code); the error is shown in place of the preview rather than
 * thrown at the editor.
 */
export function useGeneratedEntry(): GeneratedEntry {
  const { metadata, edges, kind, nameStyle, workflowEnvVars, runtimeResources, runtimeProvider } =
    useWorkflowStore(
      useShallow((s) => ({
        metadata: s.metadata,
        edges: s.edges,
        kind: s.kind,
        nameStyle: s.nameStyle,
        workflowEnvVars: s.workflowEnvVars,
        runtimeResources: s.runtimeResources,
        runtimeProvider: s.runtimeProvider,
      })),
    )
  // Node content only: moving a node does not change the generated code, so a
  // drag does not generate it again.
  const irNodes = useIrNodes()
  const nodeTypes = useMemo(() => irNodes.map((node) => node.type), [irNodes])
  const templateResolver = useNodeTemplates(nodeTypes)

  return useMemo<GeneratedEntry>(() => {
    if (irNodes.length === 0) return { path: null, source: null, error: null }
    const envVarNames = workflowEnvVars.flatMap((variable) => {
      const name = splitSecretName(variable.name).name.trim()
      return name ? [name] : []
    })
    const entryPath = kind === 'script' ? UNIVERSAL_FUNCTION_PATH : UNIVERSAL_WORKFLOW_PATH
    try {
      const ir = buildIRFromState({
        metadata,
        nodes: asFlowNodes(irNodes),
        edges,
        kind,
        nameStyle,
        workflowEnvVars,
        runtimeResources,
        runtimeProvider,
        // Only the graph module is shown here, which the Trigger node doesn't change.
        trigger: null,
      })
      if (kind === 'script') {
        const bundle = generateUniversalFunctionBundle(ir as ScriptIR, {
          templateResolver,
          envVarNames,
        })
        return {
          path: entryPath,
          source: bundle.files.find((file) => file.path === entryPath)?.source ?? null,
          error: null,
        }
      }
      const bundle = generateUniversalWorkflowBundle(ir as WorkflowIR, {
        templateResolver,
        envVarNames,
      })
      const path = bundle.primary ?? entryPath
      return {
        path,
        source: bundle.files.find((file) => file.path === path)?.source ?? null,
        error: null,
      }
    } catch (error) {
      return {
        path: entryPath,
        source: null,
        error: error instanceof Error ? error.message : 'The graph couldn’t be generated.',
      }
    }
  }, [
    metadata,
    irNodes,
    edges,
    kind,
    workflowEnvVars,
    runtimeResources,
    runtimeProvider,
    templateResolver,
  ])
}
