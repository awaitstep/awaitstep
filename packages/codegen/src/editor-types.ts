import type { ResourceDeclaration } from '@awaitstep/ir'
import { RUNTIME_MODULE_SOURCE } from '@awaitstep/sdk/runtime-source'
import { escapeJsdoc, propertyKey } from './output-types.js'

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
