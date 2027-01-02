import type { Monaco } from '@monaco-editor/react'
import { envDeclarationLines, scopeDeclarationLines } from '@awaitstep/codegen'
import {
  CLOUDFLARE_BINDING_TYPES,
  CLOUDFLARE_ENV_FIRST_LINES,
} from '@awaitstep/provider-cloudflare/editor-types'
import type { NodeDefinition, ResourceDeclaration, NameStyle } from '@awaitstep/ir'

export interface WorkflowTypeContextInput {
  kind: 'workflow' | 'script'
  nodes: { id: string; name: string; type: string }[]
  nameStyle: NameStyle
  /**
   * Names code reads bare beside the node outputs (`bareScopeNames`): what
   * inline steps declare, a loop's item, a catch arm's `err`, for inline code
   * and for conditions and loop collections.
   */
  scopeNames?: readonly string[]
  /** Of `scopeNames`, those declared with `let` or `var`: a later step may set them. */
  reassignableNames?: readonly string[]
  /** Declared env var names as code reads them (values never reach the browser). */
  envVarNames: string[]
  bindings: ResourceDeclaration[]
  /** Set when the editor has loaded that provider's type pack. */
  providerTypes?: 'cloudflare' | null
  resolveDefinition: (nodeType: string) => NodeDefinition | undefined
}

/**
 * The workflow-specific ambient d.ts: a typed Env from declared env vars and
 * resources, one typed const per node output (from the node definition's
 * outputSchema, `any` when a node declares none), and for scripts the
 * runGraph signature with its EXPORT_ outputs. Provider binding interfaces
 * are only named when that provider's type pack is loaded; otherwise every
 * resource is `any`, which keeps a neutral project callable.
 */
export function buildWorkflowContextDts(input: WorkflowTypeContextInput): string {
  const lines: string[] = ['// Generated per-workflow ambient types — do not edit.', '']

  const providerTypes = input.providerTypes ?? null
  lines.push(
    ...envDeclarationLines({
      envVarNames: input.envVarNames,
      bindings: input.bindings,
      first: providerTypes === 'cloudflare' ? CLOUDFLARE_ENV_FIRST_LINES : [],
      // `any`, not `unknown`: kinds without a modeled interface (ai, vectorize,
      // hyperdrive, ...) must stay callable — with validation on, `unknown`
      // turns every method call into a TS2339 squiggle.
      typeOf: (binding) =>
        providerTypes === 'cloudflare' ? (CLOUDFLARE_BINDING_TYPES[binding.kind] ?? 'any') : 'any',
    }),
  )
  lines.push('', ...scopeDeclarationLines(input))

  return lines.join('\n') + '\n'
}

const WORKFLOW_CONTEXT_LIB_URI = 'file:///awaitstep/workflow-context.d.ts'

let last: { monaco: Monaco; dts: string } | undefined

/**
 * Installs (or replaces) the per-workflow ambient lib. Content-compared so
 * canvas interactions that don't change the type surface (drags, renames of
 * unrelated fields) never churn the TypeScript worker.
 */
export function setWorkflowTypeContext(monaco: Monaco, dts: string): void {
  if (last && last.monaco === monaco && last.dts === dts) return
  last = { monaco, dts }
  const ts = monaco.typescript
  ts.typescriptDefaults.addExtraLib(dts, WORKFLOW_CONTEXT_LIB_URI)
  ts.javascriptDefaults.addExtraLib(dts, WORKFLOW_CONTEXT_LIB_URI)
}

/** Test/workspace reset: the next context is written even if it is identical. */
export function resetWorkflowTypeContext(): void {
  last = undefined
}
