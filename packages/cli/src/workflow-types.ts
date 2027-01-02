import {
  configFields,
  isBuiltinNodeType,
  type ConfigField,
  type NodeDefinition,
} from '@awaitstep/ir'
import { NODE_HELPERS, WORKFLOW_MODULE } from './workflow-file.js'

/**
 * The types of a workflow file's helpers, as a module an editor resolves
 * `@awaitstep/cli` to: one helper per built-in node and one `node('<id>', …)`
 * per installed node, each knowing its inputs from the node's definition. So
 * a misspelt input, a value outside a node's options or a path a node doesn't
 * have is a red line while typing, with no instance in reach.
 *
 * A red line is help, not a refusal: `check` and `push` judge the file.
 */
export const WORKFLOW_TYPES_FILE = 'workflow.d.ts'

const IDENTIFIER = /^[A-Za-z_$][\w$]*$/
const key = (name: string) => (IDENTIFIER.test(name) ? name : JSON.stringify(name))
const text = (value: string) => JSON.stringify(value)

function pascal(id: string): string {
  const name = id
    .split(/[^A-Za-z0-9]+/)
    .filter(Boolean)
    .map((part) => part[0]!.toUpperCase() + part.slice(1))
    .join('')
  return /^[A-Za-z_]/.test(name) ? name : `Node${name}`
}

/** The type of one input. A value from an earlier node (`{{ … }}`) goes wherever a value does. */
function typeOf(field: ConfigField): string {
  const options = (field.options ?? []).map(text)
  switch (field.type) {
    case 'number':
      return 'number | FromEarlier'
    case 'boolean':
      return 'boolean | FromEarlier'
    case 'select':
      return options.length > 0 ? `${options.join(' | ')} | FromEarlier` : 'string'
    case 'multiselect':
      return options.length > 0
        ? `readonly (${options.join(' | ')})[] | FromEarlier`
        : 'readonly string[] | FromEarlier'
    case 'string':
    case 'textarea':
    case 'expression':
    case 'code':
      return 'string'
    default:
      // An object, a call's target or inputs, and kinds a newer definition may bring.
      return 'unknown'
  }
}

/** What the instance would also ask for: nothing with a default, a variable behind it or a condition to show. */
const required = (field: ConfigField) =>
  field.required === true &&
  field.default === undefined &&
  !field.envVarName &&
  field.showWhen === undefined

function comment(field: ConfigField, pad: string): string[] {
  const words = [field.label, field.description].filter(Boolean).join(': ').replace(/\*\//g, '* /')
  const said = words && !/[.!?)]$/.test(words) && field.default !== undefined ? `${words}.` : words
  const byDefault =
    field.default === undefined
      ? ''
      : ` Default: ${JSON.stringify(field.default).replace(/\*\//g, '* /')}.`
  return said || byDefault ? [`${pad}/** ${said}${byDefault} */`] : []
}

/** A node's inputs as an interface: a secret is a variable, never an input, and a step's code is a file. */
function inputsOf(definition: NodeDefinition, name: string): string {
  const lines: string[] = []
  for (const [input, field] of Object.entries(configFields(definition.configSchema))) {
    if (field.type === 'secret' || input === 'code') continue
    lines.push(...comment(field, '  '))
    lines.push(`  ${key(input)}${required(field) ? '' : '?'}: ${typeOf(field)} | null`)
  }
  return `export interface ${name} {\n${lines.join('\n')}${lines.length > 0 ? '\n' : ''}}`
}

const HEAD = `/** A value from the trigger or an earlier node, written as text: '{{fetch_order.total}}'. */
export type FromEarlier = \`\${string}{{\${string}}}\${string}\`

/** One node in a workflow: what a helper such as step('id', { … }) returns. */
export interface FlowNode {
  readonly id: string
  readonly type: string
}
/** What end() returns: the path stops here. */
export interface FlowEnd {
  readonly end: true
}
/** A path: nodes in the order they run. */
export type Flow = readonly (FlowNode | FlowEnd)[]

export interface Retries {
  limit: number
  delay: string | number
  backoff?: 'constant' | 'linear' | 'exponential'
}

/** A step's code: the default export of its file. The CLI reads the file but never runs it. */
export type StepCode = (...args: never[]) => unknown

/**
 * Holds the code of a step with inline: true. The code is part of the workflow, with no
 * retries and no saved result. It can read env, event and earlier nodes by name, and later
 * nodes can read the variables it declares.
 */
export declare function inline(code: () => unknown): StepCode

/** Settings of a node whose value a Function can return. */
export interface Exported {
  /** Whether the Function's response includes this node's value. */
  export?: boolean
  /** The value's name in the response. Leave it out to use the node's name. */
  exportAs?: string
}

/** The settings every node has beside its inputs. */
export interface NodeSettings {
  /** The name shown on the canvas and in a run's steps. */
  name: string
  /** The node's version. Built-in nodes don't need one. */
  version?: string
  provider?: string | null
  /** Retries and timeout, for a node that runs as a step. */
  config?: { retries?: Retries; timeout?: string | number }
  /** Inputs your editor doesn't know, or ones named like a setting above, such as an input called "name". */
  inputs?: Record<string, unknown>
}

/** Options for a node without paths. */
export interface GoesOn {
  /** The label of its connection to the next node, if it has one. */
  then?: string
}

/** Options for a node with paths. */
export interface PathOptions {
  /** The label of the node's own connection to the next node. Use null for no label, false for no connection. */
  then?: string | null | false
  /** Whether its paths go on to the next node when they end. */
  join?: boolean
}

export interface Connection {
  from: string
  to: string
  label?: string
}

export interface WorkflowSettings {
  name: string
  description?: string
  /** 'script' for a Function. Leave it out for a workflow. */
  kind?: 'script'
  runtime?: {
    provider?: string
    /** The variables the code reads from env. */
    env?: readonly { name: string; secret?: boolean; [more: string]: unknown }[]
    resources?: readonly { name: string; kind?: string; [more: string]: unknown }[]
    [more: string]: unknown
  }
  [more: string]: unknown
}

/** The workflow: its settings, and its nodes in the order they run. */
export declare function defineWorkflow(
  workflow: WorkflowSettings &
    (
      | { flow: Flow; entry?: never; nodes?: never; edges?: never }
      | { flow?: never; entry: string; nodes: readonly FlowNode[]; edges: readonly Connection[] }
    ),
): unknown

/** Stops a path of a branch or a wait here, so it doesn't go on to the next node. */
export declare function end(): FlowEnd
`

/** The paths each kind of node that opens paths takes. */
const PATHS: Readonly<Record<string, string>> = {
  loop: '{ body?: Flow }',
  try_catch: '{ try?: Flow; catch?: Flow; finally?: Flow }',
  wait_for_event: '{ onEvent?: Flow; onTimeout?: Flow }',
  parallel: 'Readonly<Record<string, Flow>> | readonly Flow[]',
}

/** The built-in kinds whose value a function can return. */
const EXPORTED: ReadonlySet<string> = new Set([
  'step',
  'http_request',
  'sub_workflow',
  'sub_script',
])

function helperOf(definition: NodeDefinition): string {
  const helper = NODE_HELPERS[definition.id]!
  const inputs = `${pascal(definition.id)}Inputs`
  const about = `/** ${(definition.description ?? definition.name).replace(/\*\//g, '* /')} */`
  if (definition.id === 'branch') {
    // A branch's paths go by the labels of its own conditions.
    return [
      inputsOf(definition, inputs),
      about,
      `export declare function ${helper}<const Label extends string>(`,
      `  id: string,`,
      `  settings: NodeSettings & Omit<${inputs}, 'branches'> & {`,
      `    /** The paths: each has a label and a condition. The path with an empty condition runs when no other does. */`,
      `    branches: readonly { label: Label; condition: string }[]`,
      `  },`,
      `  paths?: { [Path in Label]?: Flow },`,
      `  options?: PathOptions,`,
      `): FlowNode`,
    ].join('\n')
  }
  const code =
    definition.id === 'step'
      ? ` & { /** The step's code: import it at the top of this file and use its name here. Or write the file's path, such as './steps/fetch-order.ts'. */ code: StepCode | \`./\${string}\` }`
      : ''
  const exported = EXPORTED.has(definition.id) ? ' & Exported' : ''
  const paths = Object.hasOwn(PATHS, definition.id) ? PATHS[definition.id] : undefined
  return [
    inputsOf(definition, inputs),
    about,
    `export declare function ${helper}(`,
    `  id: string,`,
    `  settings: NodeSettings & ${inputs}${code}${exported},`,
    ...(paths ? [`  paths?: ${paths},`, `  options?: PathOptions,`] : [`  options?: GoesOn,`]),
    `): FlowNode`,
  ].join('\n')
}

function installedName(definition: NodeDefinition, taken: Set<string>): string {
  let inputs = `${pascal(definition.id)}Inputs`
  for (let count = 2; taken.has(inputs); count++) inputs = `${pascal(definition.id)}${count}Inputs`
  taken.add(inputs)
  return inputs
}

/** The module's declarations for the node kinds given: the built-in ones and those installed here. */
export function workflowModuleTypes(definitions: readonly NodeDefinition[]): string {
  const sorted = [...definitions].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
  const builtin = sorted.filter(
    (definition) => isBuiltinNodeType(definition.id) && Object.hasOwn(NODE_HELPERS, definition.id),
  )
  const taken = new Set(builtin.map((definition) => `${pascal(definition.id)}Inputs`))
  const installed = sorted
    .filter((definition) => !isBuiltinNodeType(definition.id))
    .map((definition) => ({ definition, inputs: installedName(definition, taken) }))
  return [
    `// The types of ${WORKFLOW_MODULE}'s workflow helpers, for the nodes installed in this repository.`,
    HEAD,
    ...builtin.map(helperOf),
    ...installed.map(({ definition, inputs }) => inputsOf(definition, inputs)),
    [
      `/** The nodes installed in this repository, each with its inputs. */`,
      `export interface InstalledNodes {`,
      ...installed.map(
        ({ definition, inputs }) =>
          `  /** ${(definition.description ?? definition.name).replace(/\*\//g, '* /')} */\n  ${key(definition.id)}: ${inputs}`,
      ),
      `}`,
    ].join('\n'),
    [
      `/**`,
      ` * A node you installed: node('slack', 'tell_team', { … }). If it isn't installed in this`,
      ` * repository, its inputs aren't checked. To install it, run \`awaitstep node add <id>\`.`,
      ` */`,
      `export declare function node<Kind extends keyof InstalledNodes | (string & {})>(`,
      `  type: Kind,`,
      `  id: string,`,
      `  settings: NodeSettings &`,
      `    Exported & {`,
      `      version: string`,
      `      /** Run this node as part of the workflow, with no retries and no saved result. */`,
      `      inline?: boolean`,
      `    } & (Kind extends keyof InstalledNodes`,
      `      ? InstalledNodes[Kind]`,
      `      : Record<string, unknown>),`,
      `  options?: GoesOn,`,
      `): FlowNode`,
    ].join('\n'),
    '',
  ].join('\n\n')
}
