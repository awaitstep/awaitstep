import { GeneratorRegistry } from '../node-generator.js'
import type { GeneratorLookup, NodeGenerate } from '../node-generator.js'
import type { BuiltinNodeType } from '@awaitstep/ir'
import { generateStep } from './generators/step.js'
import { generateSleep, generateSleepUntil } from './generators/sleep.js'
import { generateHeldBranch } from './generators/branch.js'
import { generateHeldPromiseContainer } from './generators/container-utils.js'
import { generateHttp } from './generators/http.js'
import { generateHeldWaitForEvent } from './generators/wait-for-event.js'
import { generateHeldTryCatch } from './generators/try-catch.js'
import { generateHeldLoop } from './generators/loop.js'
import { generateBreak } from './generators/break.js'
import { generateSubWorkflow } from './generators/sub-workflow.js'
import { generateSubScript } from './generators/sub-script.js'
import { containerGenerate } from './held-code.js'

/**
 * The provider-neutral generator for every builtin node type. Provider
 * packages register their own primitives on top; a node type a provider adds
 * (a sub-workflow call, a service binding) is never part of this set.
 *
 * Sub-workflow and sub-script are here too: their generated code calls the
 * runtime's platform adapter, so the node is portable and each provider
 * decides how the call is carried out.
 */
const builtinGeneratorFns: Record<BuiltinNodeType, NodeGenerate> = {
  step: ({ node, ctx, mode }) => generateStep(node, ctx, mode),
  sleep: ({ node }) => generateSleep(node),
  sleep_until: ({ node }) => generateSleepUntil(node),
  branch: containerGenerate(generateHeldBranch),
  parallel: containerGenerate(generateHeldPromiseContainer),
  http_request: ({ node, ctx, mode }) => generateHttp(node, ctx, mode),
  wait_for_event: containerGenerate(generateHeldWaitForEvent),
  try_catch: containerGenerate(generateHeldTryCatch),
  loop: containerGenerate(generateHeldLoop),
  break: ({ node, ctx }) => generateBreak(node, ctx),
  sub_workflow: ({ node, ctx, mode }) => generateSubWorkflow(node, ctx, mode),
  sub_script: ({ node, ctx, mode }) => generateSubScript(node, ctx, mode),
}

/** Builds a registry preloaded with the provider-neutral builtin set. */
export function createBuiltinGeneratorRegistry(): GeneratorRegistry {
  const registry = new GeneratorRegistry()
  for (const [type, generate] of Object.entries(builtinGeneratorFns)) {
    registry.register({ type, generate })
  }
  return registry
}

/**
 * The default lookup when callers supply no registry. Sealed at the type
 * level (GeneratorLookup exposes only `get`); nothing else holds the mutable
 * reference.
 */
export const builtinGenerators: GeneratorLookup = createBuiltinGeneratorRegistry()
