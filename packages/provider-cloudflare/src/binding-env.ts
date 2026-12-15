import type { ArtifactIR, WorkflowIR } from '@awaitstep/ir'
import type { EnvBinding } from '@awaitstep/codegen'
import {
  detectBindings,
  RESERVED_PREFIX,
  SELF_BINDING,
  type BindingRequirement,
} from './codegen/bindings.js'
import { CF_ENV_TYPE } from './codegen/env-types.js'
import { getSubWorkflowBindings } from './codegen/generators/sub-workflow.js'
import { getSubScriptBindings } from './codegen/generators/sub-script.js'

/** Where a binding is written down, as opposed to guessed from an `env.` name. */
const DECLARED_SOURCES = new Set<BindingRequirement['source']>(['declaration', 'profile', 'usage'])

/**
 * A name the generated Worker binds itself: the workflow's own binding and
 * every `AWAITSTEP_` name (run reporting, the run tracker, derived call bindings).
 */
export function isReservedBindingName(name: string): boolean {
  const upper = name.toUpperCase()
  return upper === SELF_BINDING || upper.startsWith(RESERVED_PREFIX)
}

/**
 * The resource bindings the workflow writes down (declared, in a profile or
 * through an accessor), with their Worker type. Names the legacy `env.`
 * prefix scan only guesses at are left out: they may be variables.
 */
function declaredResourceBindings(ir: ArtifactIR): { name: string; type: string }[] {
  return detectBindings(ir as unknown as WorkflowIR).flatMap((binding) => {
    const type = Object.hasOwn(CF_ENV_TYPE, binding.type) ? CF_ENV_TYPE[binding.type] : null
    return type && DECLARED_SOURCES.has(binding.source) ? [{ name: binding.name, type }] : []
  })
}

/**
 * Every binding the deployed Worker's `Env` carries that code may read:
 * the ones call nodes create, the declared resource bindings and, with any
 * of those, the workflow's own binding. A workflow with none is left
 * provider-neutral: its editor has no Cloudflare types to name.
 */
export function cloudflareEnvBindings(ir: ArtifactIR): EnvBinding[] {
  const out = new Map<string, string>()
  for (const binding of getSubWorkflowBindings(ir.nodes)) out.set(binding.binding, 'Workflow')
  for (const binding of getSubScriptBindings(ir.nodes)) out.set(binding.binding, 'Fetcher')
  for (const binding of declaredResourceBindings(ir)) out.set(binding.name, binding.type)
  if (out.size > 0 && ir.kind !== 'script' && !out.has(SELF_BINDING)) {
    out.set(SELF_BINDING, 'Workflow')
  }
  return [...out].map(([name, type]) => ({ name, type }))
}

/**
 * The detected bindings less the ones the legacy `env.` prefix scan only
 * guessed at that are in fact one of the workflow's variables: reading
 * `env.SERVICE_URL` is a variable when one has that name, not a service.
 */
export function withoutGuessedVariables(
  bindings: BindingRequirement[],
  envNames: Iterable<string>,
): BindingRequirement[] {
  const names = new Set(envNames)
  return bindings.filter(
    (binding) => DECLARED_SOURCES.has(binding.source) || !names.has(binding.name),
  )
}

/**
 * Declared bindings that share a name with one of the workflow's variables
 * or secrets: both would be read as `env.<name>`. A `<NAME>_BINDING_ID`
 * variable is never uploaded, so it cannot clash.
 */
export function bindingEnvClashes(ir: ArtifactIR, envNames: Iterable<string>): string[] {
  const names = new Set([...envNames].filter((name) => !name.endsWith('_BINDING_ID')))
  return declaredResourceBindings(ir)
    .filter((binding) => names.has(binding.name))
    .map(
      (binding) =>
        `Binding '${binding.name}' has the same name as a variable or secret — rename one, both are read as env.${binding.name}`,
    )
}
