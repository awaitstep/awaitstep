import {
  isIdentifierName,
  stripExportPrefix,
  type NameStyle,
  type NodeDefinition,
  type ResourceDeclaration,
} from '@awaitstep/ir'
import { RUNTIME_MODULE_SOURCE } from '@awaitstep/sdk/runtime-source'
import { computeVarNames } from './context.js'
import { escapeJsdoc, outputSchemaToType, propertyKey } from './output-types.js'

/**
 * What an editor needs to type code that imports the generated `#awaitstep/*`
 * modules and reads `Env`: the same declarations wherever the code is edited,
 * in a browser or in files on disk. Built from the sources a bundle carries,
 * so they cannot drift from the runtime.
 */

/**
 * The provider-neutral modules every generated project can import. Provider
 * primitive modules live in a provider type pack, loaded only when the
 * project uses that provider's syntax.
 */
export const AWAITSTEP_MODULES_DTS = `declare module '#awaitstep/runtime' {
${RUNTIME_MODULE_SOURCE}
}

declare module '#awaitstep/function' {
  /** The function's bindings and declared env vars. */
  export interface Env {}
  /** Runs the node graph with the request's payload; resolves to the returned steps by key. */
  export function runGraph(env: Env, event: { payload: any }): Promise<Record<string, unknown>>
}

declare module '#awaitstep/workflow' {
  export const AWAITSTEP_RETENTION: { successRetention?: string | number; errorRetention?: string | number }
  /**
   * Starts an instance of this workflow with \`params\` as its event payload.
   * \`options.instanceId\` names it; without one, \`params.instanceId\` or the
   * id AwaitStep named for the run does, else one is picked.
   */
  export function startWorkflow(
    env: unknown,
    params: unknown,
    options?: { instanceId?: string },
  ): Promise<{ instanceId: string }>
  /** The status of an instance, or null when there is none by that id. */
  export function workflowStatus(env: unknown, instanceId: string): Promise<unknown>
  /** An instance of this workflow by id — its status and a way to send it an event — or null when there is none. */
  export function getInstance(
    env: unknown,
    instanceId: string,
  ): Promise<import('#awaitstep/runtime').WorkflowInstanceHandle | null>
  /**
   * Sends an event to an instance of this workflow: \`getInstance\`, then its \`sendEvent\`.
   * A wait for an event of this \`type\` takes its onEvent path; its value is the event, with \`payload\` as sent.
   * Throws InstanceNotFoundError when there is no instance by that id.
   */
  export function sendEvent(env: unknown, instanceId: string, type: string, payload?: unknown): Promise<void>
}
`

/**
 * The editor's built-in globals: a Worker's, not a browser page's. The
 * target's default lib adds the DOM, whose `window.event` clashes with a
 * step's own `event` and wins (`event.payload` then reads as a DOM Event's).
 * fetch, Request, URL, crypto, console and timers all come with the worker lib.
 */
export const EDITOR_LIB = [
  'es2022',
  'webworker',
  'webworker.iterable',
  'webworker.asynciterable',
] as const

export interface EnvDeclarationInput {
  /** Declared env var names as code reads them. */
  envVarNames: readonly string[]
  bindings: readonly ResourceDeclaration[]
  /** Lines put first inside the interface, such as a binding every workflow of a provider has. */
  first?: readonly string[]
  /** The type a binding is declared with; `any` when none is given, which keeps every call on it valid. */
  typeOf?: (binding: ResourceDeclaration) => string
}

/**
 * The ambient `Env` of one workflow, as lines: its declared env vars and
 * resources. It ends in an open `any` index signature: bindings derived at
 * generate time are not declared here, and reading or calling one must not be
 * a type error.
 */
export function envDeclarationLines(input: EnvDeclarationInput): string[] {
  const lines = ['declare interface Env {', ...(input.first ?? [])]
  for (const name of input.envVarNames) lines.push(`  ${propertyKey(name)}: string;`)
  for (const binding of input.bindings) {
    if (binding.resourceName) lines.push(`  /** ${escapeJsdoc(binding.resourceName)} */`)
    lines.push(`  ${propertyKey(binding.name)}: ${input.typeOf?.(binding) ?? 'any'};`)
  }
  lines.push('  [binding: string]: any;', '}')
  return lines
}

export interface ScopeDeclarationInput {
  kind: 'workflow' | 'script'
  nodes: readonly { id: string; name: string; type: string }[]
  nameStyle: NameStyle
  /**
   * Names code reads bare beside the node outputs: what inline steps declare,
   * a loop's item, a catch path's `err`.
   */
  scopeNames?: readonly string[]
  /** Of `scopeNames`, those declared with `let` or `var`: a later step may set them. */
  reassignableNames?: readonly string[]
  resolveDefinition: (nodeType: string) => NodeDefinition | undefined
}

const jsdoc = (text: string) => `/** ${escapeJsdoc(text)} */`

/**
 * What a workflow's code reads bare, as ambient declarations after its `Env`:
 * `env`, `event`, one typed name per node output (from the node definition's
 * outputSchema, `any` when it declares none), the names in scope beside
 * those, and for a function the `runGraph` signature with its exports.
 */
export function scopeDeclarationLines(input: ScopeDeclarationInput): string[] {
  const lines: string[] = [
    '/** Environment bindings and variables for this workflow. */',
    'declare const env: Env;',
    '',
  ]
  // Every step has the run's event in scope, on any provider: a workflow's
  // from its run, a function's from runGraph. Declared here so it never
  // falls through to another global of that name.
  if (input.kind === 'script') {
    lines.push('/** What the function was called with. */')
    lines.push('declare const event: { payload: any };')
  } else {
    lines.push('/** The run: what it was started with, when, and its instance id. */')
    lines.push(
      'declare const event: { readonly payload: any; timestamp: Date; instanceId: string };',
    )
  }
  lines.push('')

  const varNames = computeVarNames({ nodes: [...input.nodes], nameStyle: input.nameStyle })
  // An inline step whose own `let` has its node's name is still reassignable.
  const reassignable = new Set(input.reassignableNames)
  for (const node of input.nodes) {
    const varName = varNames.get(node.id)
    if (!varName) continue
    const schema = input.resolveDefinition(node.type)?.outputSchema
    const type = schema && Object.keys(schema).length > 0 ? outputSchemaToType(schema) : 'any'
    lines.push(jsdoc(`Output of node "${node.name}" (${node.type})`))
    lines.push(`declare ${reassignable.has(varName) ? 'let' : 'const'} ${varName}: ${type};`)
  }

  // Declared for every file, as the node outputs are: the language service
  // has no scope narrower than the project. A name already declared above
  // keeps that declaration, and one that is no identifier (a loop item still
  // being typed) is left out, so it cannot break the lines around it.
  const declared = new Set(['env', 'event', ...varNames.values()])
  const inScope: string[] = []
  for (const name of input.scopeNames ?? []) {
    if (declared.has(name) || !isIdentifierName(name)) continue
    declared.add(name)
    inScope.push(`declare ${reassignable.has(name) ? 'let' : 'const'} ${name}: any;`)
  }
  if (inScope.length > 0)
    lines.push('', '// In scope for inline step code, conditions and loop collections.', ...inScope)

  if (input.kind === 'script') {
    const exports = input.nodes
      .filter((n) => n.name.startsWith('EXPORT_'))
      .map((n) => {
        const schema = input.resolveDefinition(n.type)?.outputSchema
        const type =
          schema && Object.keys(schema).length > 0 ? outputSchemaToType(schema, '  ') : 'any'
        return `  ${propertyKey(stripExportPrefix(n.name))}: ${type};`
      })
    lines.push('')
    lines.push('/** Runs the canvas graph; EXPORT_-named node outputs surface on the result. */')
    lines.push('declare function runGraph(env: Env, event?: unknown): Promise<{')
    lines.push(...exports)
    lines.push('}>;')
  }
  return lines
}
