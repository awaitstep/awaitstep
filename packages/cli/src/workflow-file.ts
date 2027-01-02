import ts from 'typescript'
import {
  IR_VERSION,
  edgesOfFlow,
  flowOf,
  isArmContainerType,
  isBuiltinNodeType,
  sameFlowEdges,
  type FlowArm,
  type FlowEdge,
  type FlowItem,
  type FlowStep,
  type LocalEdge,
  type LocalGraph,
  type LocalNode,
} from '@awaitstep/ir'

/**
 * A workflow written as one TypeScript file: its settings, its nodes with
 * their inputs, and the order they run in. The file is read, never run: it
 * holds calls and plain values only, so reading it is as safe as reading JSON
 * and every problem has a line.
 */
export const WORKFLOW_FILE = 'workflow.ts'

/** The module the file imports its helpers from. */
export const WORKFLOW_MODULE = '@awaitstep/cli'

const BUILTIN_VERSION = '1.0.0'
/** The provider a node has when neither it nor the workflow's runtime names one. */
const DEFAULT_PROVIDER = 'cloudflare'
/**
 * The settings a file may leave out, as a workflow made today has them.
 * A document from before names were lowercased says `nameStyle: 'typed'`.
 */
const USUAL_SETTINGS: Record<string, unknown> = { irVersion: IR_VERSION, nameStyle: 'lowercase' }

/** The helper a node of a built-in type is written with; any other node is `node('<type>', …)`. */
export const NODE_HELPERS: Readonly<Record<string, string>> = {
  step: 'step',
  sleep: 'sleep',
  sleep_until: 'sleepUntil',
  branch: 'branch',
  parallel: 'parallel',
  http_request: 'httpRequest',
  wait_for_event: 'waitForEvent',
  try_catch: 'tryCatch',
  loop: 'loop',
  break: 'breakLoop',
  sub_workflow: 'subWorkflow',
  sub_script: 'subScript',
}
const TYPE_OF_HELPER: Readonly<Record<string, string>> = Object.fromEntries(
  Object.entries(NODE_HELPERS).map(([type, helper]) => [helper, type]),
)
const ANY_NODE = 'node'
const END = 'end'
const DEFINE = 'defineWorkflow'

/** A node's own settings in the file; every other key of its settings is one of its inputs. */
const NODE_KEYS = ['name', 'version', 'provider', 'config', 'code', 'inputs'] as const
/** What a node call itself says of its node: nothing written under `inputs.$node` replaces these. */
const NODE_OWN_FIELDS: ReadonlySet<string> = new Set(['id', 'type', 'data', ...NODE_KEYS])
const isNodeKey = (key: string) => (NODE_KEYS as readonly string[]).includes(key)

/** Kinds whose own connection to what follows is `then` unless the file says otherwise. */
const THEN_BY_DEFAULT: ReadonlySet<string> = new Set(['loop', 'parallel', 'try_catch'])
/** Kinds whose paths lead on to what follows unless the file says otherwise. */
const JOIN_BY_DEFAULT: ReadonlySet<string> = new Set(['branch', 'wait_for_event'])
const THEN = 'then'

export interface WorkflowFileProblem {
  line: number
  message: string
  nodeId?: string
}

/** Where a node's settings sit in the text: what an edit of one node replaces. */
export interface NodeSpan {
  start: number
  end: number
}

export interface WorkflowFileRead {
  graph: LocalGraph
  /** Each node's settings in the text, by node id. */
  settings: Record<string, NodeSpan>
  /** The name a step's code is imported under, for each step written that way, by node id. */
  imported: Record<string, string>
}

export type WorkflowFileResult =
  { ok: true; value: WorkflowFileRead } | { ok: false; problems: WorkflowFileProblem[] }

/** How a connection is known in the layout file, where its id is kept. */
export function edgeKey(edge: { from: string; to: string; label?: string }): string {
  return `${edge.from} → ${edge.to}${edge.label === undefined ? '' : ` (${edge.label})`}`
}

/** The ids of a graph's connections by {@link edgeKey}: the file itself holds none. */
export function edgeIdsOf(graph: Pick<LocalGraph, 'edges'>): Record<string, string> {
  return Object.fromEntries(graph.edges.map((edge) => [edgeKey(edge), edge.id]))
}

// ---------------------------------------------------------------------------
// Writing

const IDENTIFIER = /^[A-Za-z_$][\w$]*$/

function quoted(text: string): string {
  return `'${JSON.stringify(text).slice(1, -1).replace(/\\"/g, '"').replace(/'/g, "\\'")}'`
}

function key(name: string): string {
  return IDENTIFIER.test(name) ? name : quoted(name)
}

const LINE = 88

/** A name written as it is, not as text: a step's code, imported at the top of the file. */
class Bare {
  constructor(readonly name: string) {}
}

/** A plain value as TypeScript: short ones on a line, the rest one entry a line. */
function literal(value: unknown, pad: string, broken = false): string {
  if (value instanceof Bare) return value.name
  if (typeof value === 'string') return quoted(value)
  if (value === null || typeof value !== 'object') return JSON.stringify(value) ?? 'null'
  const inner = pad + '  '
  const entries = Array.isArray(value)
    ? value.map((one) => literal(one, inner))
    : Object.entries(value)
        .filter(([, one]) => one !== undefined)
        .map(([name, one]) => `${key(name)}: ${literal(one, inner)}`)
  const [open, close] = Array.isArray(value) ? ['[', ']'] : ['{', '}']
  if (entries.length === 0) return open + close
  const flat = Array.isArray(value) ? `[${entries.join(', ')}]` : `{ ${entries.join(', ')} }`
  if (!broken && !flat.includes('\n') && pad.length + flat.length <= LINE) return flat
  return `${open}\n${entries.map((entry) => `${inner}${entry},`).join('\n')}\n${pad}${close}`
}

/** The name each step's code file is imported under, by the file's path in the folder. */
type StepImports = ReadonlyMap<string, string>
const NO_IMPORTS: StepImports = new Map()

/** Words a step's import can't be named: the language's own, and the helpers' names. */
const RESERVED_WORDS =
  'break case catch class const continue debugger default delete do else enum export extends false finally for function if import in instanceof new null return super switch this throw true try typeof var void while with yield let static implements interface package private protected public await async of type'.split(
    ' ',
  )

/** As a module is named where it is imported: `./steps/charge-order.ts` is `./steps/charge-order`. */
const specifierOf = (path: string) => `./${path.replace(/\.ts$/, '')}`

/**
 * The steps whose code is a module, each with a name to import it under, made
 * from its file's name: `steps/charge-order.ts` is `chargeOrder`. A step that
 * runs inline holds lines of code, not a module, and keeps its path as text.
 */
function stepImports(graph: LocalGraph): Map<string, string> {
  const reserved = new Set([
    ...RESERVED_WORDS,
    DEFINE,
    END,
    ANY_NODE,
    ...Object.values(NODE_HELPERS),
  ])
  const taken = new Set<string>()
  const imports = new Map<string, string>()
  for (const node of graph.nodes) {
    const path = node.code
    if (typeof path !== 'string' || imports.has(path)) continue
    if (node.inputs?.['inline'] === true || !/^[\w./-]+\.ts$/.test(path) || path.includes('..')) {
      continue
    }
    const words = path.slice(path.lastIndexOf('/') + 1, -'.ts'.length).split(/[^A-Za-z0-9]+/)
    const joined = words
      .filter(Boolean)
      .map((word, index) => (index === 0 ? word : word[0]!.toUpperCase() + word.slice(1)))
      .join('')
    const named = /^[A-Za-z_$]/.test(joined) ? joined : `step${joined}`
    const base = reserved.has(named) ? `${named}Step` : named
    let name = base
    for (let count = 2; taken.has(name); count++) name = `${base}${count}`
    taken.add(name)
    imports.set(path, name)
  }
  return imports
}

/** A node's settings as the file holds them: its own first, then its inputs. */
function settingsOf(
  node: LocalNode,
  provider: string | undefined,
  imports: StepImports = NO_IMPORTS,
): Record<string, unknown> {
  const { id: _id, type, name, version, provider: own, config, code, inputs, ...rest } = node
  const clash: Record<string, unknown> = {}
  const flat: Record<string, unknown> = {}
  for (const [name, value] of Object.entries(inputs ?? {})) {
    ;(isNodeKey(name) ? clash : flat)[name] = value
  }
  return {
    name,
    ...(!(isBuiltinNodeType(type) && version === BUILTIN_VERSION) && { version }),
    ...(own !== provider && { provider: own ?? null }),
    ...(config !== undefined && { config }),
    ...(code !== undefined && {
      code: imports.has(code) ? new Bare(imports.get(code)!) : `./${code}`,
    }),
    ...flat,
    ...(Object.keys(clash).length > 0 && { inputs: clash }),
    // Anything else a node holds is kept as it is.
    ...(Object.keys(rest).length > 0 && { inputs: { ...clash, $node: rest } }),
  }
}

interface Written {
  text: string
  helpers: Set<string>
}

function call(
  node: LocalNode,
  provider: string | undefined,
  pad: string,
  helpers: Set<string>,
  more: string[] = [],
  imports: StepImports = NO_IMPORTS,
): string {
  const helper = Object.hasOwn(NODE_HELPERS, node.type) ? NODE_HELPERS[node.type]! : ANY_NODE
  helpers.add(helper)
  const lead = [...(helper === ANY_NODE ? [quoted(node.type)] : []), quoted(node.id)]
  const settings = settingsOf(node, provider, imports)
  const written = (broken: boolean) =>
    `${helper}(${[...lead, literal(settings, pad, broken), ...more].join(', ')})`
  const line = written(false)
  return pad.length + line.split('\n')[0]!.length <= LINE ? line : written(true)
}

function options(values: Record<string, unknown>): string[] {
  const set = Object.entries(values).filter(([, value]) => value !== undefined)
  return set.length > 0 ? [literal(Object.fromEntries(set), '')] : []
}

/** What a node's call says beside its settings and paths, where it differs from the kind's usual. */
interface Said {
  then?: string | null | false
  join?: boolean
}

/** The flow as the file would be read with what each node's call says: the reader's rules, on the tree. */
function asSaid(
  flow: readonly FlowItem[],
  said: ReadonlyMap<string, Said>,
  dropped: ReadonlySet<FlowItem>,
  typeOf: (id: string) => string,
): FlowItem[] {
  return flow
    .filter((item) => !dropped.has(item))
    .map((item): FlowItem => {
      if ('end' in item) return item
      const type = typeOf(item.node)
      const says = said.get(item.node) ?? {}
      if (!isArmContainerType(type)) {
        return { node: item.node, ...(typeof says.then === 'string' && { via: says.then }) }
      }
      const then = says.then === undefined ? (THEN_BY_DEFAULT.has(type) ? THEN : false) : says.then
      return {
        node: item.node,
        ...(item.arms && {
          arms: item.arms.map((arm) => ({
            ...arm,
            items: asSaid(arm.items, said, dropped, typeOf),
          })),
        }),
        ...(then !== false && { via: then }),
        ...((says.join ?? JOIN_BY_DEFAULT.has(type)) && { open: true }),
      }
    })
}

/**
 * The flow as text, saying no more than it must: an option is left out where
 * the kind's usual reading gives the same connections (a last loop needs no
 * `then: false`, a path that ends the workflow no `end()`).
 */
function flowText(
  flow: readonly FlowItem[],
  nodes: ReadonlyMap<string, LocalNode>,
  provider: string | undefined,
  edges: readonly FlowEdge[],
  imports: StepImports,
): Written {
  const helpers = new Set<string>()
  const typeOf = (id: string) => nodes.get(id)!.type
  const said = new Map<string, Said>()
  const ends: FlowItem[] = []
  const walk = (items: readonly FlowItem[]) => {
    for (const item of items) {
      if ('end' in item) {
        ends.push(item)
        continue
      }
      const type = typeOf(item.node)
      if (!isArmContainerType(type)) {
        if (typeof item.via === 'string') said.set(item.node, { then: item.via })
        continue
      }
      said.set(item.node, {
        then: item.via === undefined ? false : item.via,
        join: item.open ?? false,
      })
      for (const arm of item.arms ?? []) walk(arm.items)
    }
  }
  walk(flow)
  const dropped = new Set<FlowItem>()
  const holds = () =>
    sameFlowEdges(edgesOfFlow(asSaid(flow, said, dropped, typeOf), typeOf).edges, edges)
  for (const id of [...said.keys()]) {
    if (!isArmContainerType(typeOf(id))) continue
    for (const option of ['then', 'join'] as const) {
      const full = said.get(id)!
      const { [option]: _left, ...rest } = full
      said.set(id, rest)
      if (!holds()) said.set(id, full)
    }
  }
  for (const end of ends) {
    dropped.add(end)
    if (!holds()) dropped.delete(end)
  }

  function list(items: readonly FlowItem[], pad: string): string {
    const kept = items.filter((item) => !dropped.has(item))
    if (kept.length === 0) return '[]'
    const inner = pad + '  '
    const lone = kept.length === 1 ? kept[0]! : undefined
    // One short node stays on the line of its path. Only a node without paths of its own is
    // tried: writing one with paths twice, at every level, doubles the work with each level.
    if (lone && ('end' in lone || (lone.arms ?? []).length === 0)) {
      const only = item_(lone, pad)
      if (!only.includes('\n') && pad.length + only.length + 12 <= LINE) return `[${only}]`
    }
    return `[\n${kept.map((item) => `${inner}${item_(item, inner)},`).join('\n')}\n${pad}]`
  }
  function item_(item: FlowItem, pad: string): string {
    if ('end' in item) {
      helpers.add(END)
      return `${END}()`
    }
    const node = nodes.get(item.node)!
    const says = said.get(item.node) ?? {}
    if (!isArmContainerType(node.type)) {
      return call(node, provider, pad, helpers, options({ then: says.then }), imports)
    }
    const opts = options({ then: says.then, join: says.join })
    const arms = armsText(item, pad)
    return call(
      node,
      provider,
      pad,
      helpers,
      [...(arms !== null || opts.length > 0 ? [arms ?? '{}'] : []), ...opts],
      imports,
    )
  }
  function armsText(item: FlowStep, pad: string): string | null {
    const arms = item.arms ?? []
    if (arms.length === 0) return null
    const inner = pad + '  '
    if (arms.every((arm) => arm.label === undefined)) {
      return `[\n${arms.map((arm) => `${inner}${list(arm.items, inner)},`).join('\n')}\n${pad}]`
    }
    return `{\n${arms
      .map((arm) => `${inner}${key(arm.label!)}: ${list(arm.items, inner)},`)
      .join('\n')}\n${pad}}`
  }
  return { text: list(flow, '  '), helpers }
}

/** Whether a flow's paths can be written down: named apart, or all unnamed. */
function writable(flow: readonly FlowItem[]): boolean {
  return flow.every((item) => {
    if ('end' in item) return true
    const arms: FlowArm[] = item.arms ?? []
    const labels = arms.map((arm) => arm.label)
    const named = labels.filter((label) => label !== undefined)
    return (
      (named.length === 0 || named.length === labels.length) &&
      new Set(named).size === named.length &&
      arms.every((arm) => writable(arm.items))
    )
  })
}

/**
 * A graph without its list of project files by path. Those are the other
 * files in the workflow's folder, so its file names none of them; a file the
 * graph keeps whole stays.
 */
export function withoutFileList(graph: LocalGraph): LocalGraph {
  if (!graph.runtime?.files) return graph
  const { files, ...runtime } = graph.runtime
  const whole = files.filter((file) => typeof file !== 'string')
  const kept = { ...runtime, ...(whole.length > 0 && { files: whole }) }
  // In place, so the settings keep the order they came in.
  return Object.fromEntries(
    Object.entries(graph).flatMap(([name, value]) =>
      name !== 'runtime' ? [[name, value]] : Object.keys(kept).length > 0 ? [[name, kept]] : [],
    ),
  ) as LocalGraph
}

function fileText(
  whole: LocalGraph,
  body: string[],
  helpers: Set<string>,
  imports: StepImports,
): string {
  const graph = withoutFileList(whole)
  const { name, description, entry: _entry, nodes: _nodes, edges: _edges, ...top } = graph
  const names = [DEFINE, ...[...helpers].sort()]
  // What a current workflow has is left out: a file started by hand needs neither line.
  const usual = { ...top, nameStyle: top.nameStyle ?? 'typed' }
  const settings = Object.entries({ name, description, ...usual })
    .filter(([, value]) => value !== undefined)
    .filter(([name, value]) => !(name in USUAL_SETTINGS && USUAL_SETTINGS[name] === value))
    .map(([name, value]) => `  ${key(name)}: ${literal(value, '  ')},`)
  return [
    `import { ${names.join(', ')} } from '${WORKFLOW_MODULE}'`,
    ...[...imports].map(([path, name]) => `import ${name} from ${quoted(specifierOf(path))}`),
    '',
    `export default ${DEFINE}({`,
    ...settings,
    ...body,
    '})',
    '',
  ].join('\n')
}

/**
 * The file for a graph. It is read back before it is returned, and stands
 * for exactly the graph given: the same nodes and the same connections. A
 * graph whose paths don't open and close in order is written as a list of
 * nodes and a list of connections instead.
 */
export function workflowFileText(graph: LocalGraph): string {
  const provider = graph.runtime?.provider ?? DEFAULT_PROVIDER
  const nodes = new Map(graph.nodes.map((node) => [node.id, node]))
  const edges: FlowEdge[] = graph.edges.map((edge) => ({
    source: edge.from,
    target: edge.to,
    ...(edge.label !== undefined && { label: edge.label }),
  }))
  const same = (text: string): boolean => {
    const read = readWorkflowFile(text, edgeIdsOf(graph))
    if (!read.ok) return false
    const back = read.value.graph
    return (
      back.entry === graph.entry &&
      sameFlowEdges(
        back.edges.map((edge) => ({ source: edge.from, target: edge.to, label: edge.label })),
        edges,
      ) &&
      sameNodes(back.nodes, graph.nodes)
    )
  }
  const unique = nodes.size === graph.nodes.length
  const imports = stepImports(graph)
  const flow = unique ? flowOf({ entry: graph.entry, nodes: graph.nodes, edges }) : null
  if (flow?.ok && writable(flow.flow)) {
    const written = flowText(flow.flow, nodes, provider, edges, imports)
    const text = fileText(graph, [`  flow: ${written.text},`], written.helpers, imports)
    if (same(text)) return text
  }
  const helpers = new Set<string>()
  const listed = graph.nodes.map(
    (node) => `    ${call(node, provider, '    ', helpers, [], imports)},`,
  )
  const text = fileText(
    graph,
    [
      `  entry: ${quoted(graph.entry)},`,
      `  nodes: [\n${listed.join('\n')}\n  ],`,
      `  edges: ${literal(
        graph.edges.map(({ id: _id, ...edge }) => edge),
        '  ',
      )},`,
    ],
    helpers,
    imports,
  )
  if (!same(text)) {
    throw new Error(`The CLI can’t write this workflow as ${WORKFLOW_FILE} without changing it`)
  }
  return text
}

/** The items that have a place, by it, then the rest as they came. */
function inPlace<T extends { id: string }>(
  items: readonly T[],
  place: ReadonlyMap<string, number>,
): T[] {
  const placed = items.filter((item) => place.has(item.id))
  const rest = items.filter((item) => !place.has(item.id))
  return [...placed.sort((a, b) => place.get(a.id)! - place.get(b.id)!), ...rest]
}

/**
 * Whether two graphs are the same workflow: settings, nodes and connections,
 * whatever order they are listed in. Connection ids are the layout's to keep.
 */
export function sameWorkflow(a: LocalGraph, b: LocalGraph): boolean {
  const settings = (graph: LocalGraph) => {
    const { nodes: _nodes, edges: _edges, ...top } = withoutFileList(graph)
    return stable(top)
  }
  const joins = (graph: LocalGraph): FlowEdge[] =>
    graph.edges.map((edge) => ({
      source: edge.from,
      target: edge.to,
      ...(edge.label !== undefined && { label: edge.label }),
    }))
  return (
    settings(a) === settings(b) && sameFlowEdges(joins(a), joins(b)) && sameNodes(a.nodes, b.nodes)
  )
}

function sameNodes(a: readonly LocalNode[], b: readonly LocalNode[]): boolean {
  if (a.length !== b.length) return false
  const sorted = (nodes: readonly LocalNode[]) => [...nodes].map((node) => stable(node)).sort()
  const left = sorted(a)
  const right = sorted(b)
  return left.every((text, index) => text === right[index])
}

function stable(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stable).join(',')}]`
  if (value !== null && typeof value === 'object') {
    return `{${Object.entries(value)
      .filter(([, one]) => one !== undefined)
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
      .map(([name, one]) => `${JSON.stringify(name)}:${stable(one)}`)
      .join(',')}}`
  }
  return JSON.stringify(value) ?? 'null'
}

// ---------------------------------------------------------------------------
// Reading

class Unreadable extends Error {
  readonly node: ts.Node
  constructor(node: ts.Node, message: string) {
    super(message)
    this.node = node
  }
}

function unwrap(node: ts.Expression): ts.Expression {
  let current = node
  while (
    ts.isParenthesizedExpression(current) ||
    ts.isAsExpression(current) ||
    ts.isSatisfiesExpression(current)
  ) {
    current = current.expression
  }
  return current
}

function propertyName(name: ts.PropertyName): string | null {
  if (ts.isIdentifier(name)) return name.text
  if (ts.isStringLiteral(name) || ts.isNoSubstitutionTemplateLiteral(name)) return name.text
  if (ts.isNumericLiteral(name)) return name.text
  return null
}

/** A plain value written in the file; anything computed is refused with its place. */
function plain(expression: ts.Expression): unknown {
  const node = unwrap(expression)
  if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) return node.text
  if (ts.isNumericLiteral(node)) return Number(node.text)
  if (node.kind === ts.SyntaxKind.TrueKeyword) return true
  if (node.kind === ts.SyntaxKind.FalseKeyword) return false
  if (node.kind === ts.SyntaxKind.NullKeyword) return null
  if (
    ts.isPrefixUnaryExpression(node) &&
    node.operator === ts.SyntaxKind.MinusToken &&
    ts.isNumericLiteral(node.operand)
  ) {
    return -Number(node.operand.text)
  }
  if (ts.isArrayLiteralExpression(node)) return node.elements.map(plain)
  if (ts.isObjectLiteralExpression(node)) return Object.fromEntries(entries(node))
  throw new Unreadable(
    node,
    'Only plain values work here: text, numbers, true, false, null, lists and objects',
  )
}

function entries(node: ts.ObjectLiteralExpression): [string, unknown][] {
  return properties(node).map(([name, value]) => [name, plain(value)])
}

function properties(node: ts.ObjectLiteralExpression): [string, ts.Expression, ts.Node][] {
  const seen = new Set<string>()
  return node.properties.map((property) => {
    const name = ts.isPropertyAssignment(property) ? propertyName(property.name) : null
    if (!ts.isPropertyAssignment(property) || name === null) {
      throw new Unreadable(property, 'Write this as name: value')
    }
    if (seen.has(name)) throw new Unreadable(property, `“${name}” is set twice`)
    seen.add(name)
    return [name, property.initializer, property]
  })
}

interface LooseEnd {
  id: string
  label?: string
}

/**
 * Reads the file without running it. `edgeIds` gives the id a connection
 * already has (see {@link edgeIdsOf}); a new connection gets one from the
 * nodes it joins. `order` is the order the nodes were listed in where the
 * workflow came from: nodes and connections come back in it, with new ones
 * after. Two nodes of one name are told apart in generated code by which is
 * listed first, so the order they run in must not decide it.
 */
export function readWorkflowFile(
  text: string,
  edgeIds: Readonly<Record<string, string>> = {},
  order: readonly string[] = [],
): WorkflowFileResult {
  const file = ts.createSourceFile(
    WORKFLOW_FILE,
    text,
    ts.ScriptTarget.ES2022,
    true,
    ts.ScriptKind.TS,
  )
  const problems: WorkflowFileProblem[] = []
  const lineOf = (node: ts.Node) => file.getLineAndCharacterOfPosition(node.getStart(file)).line + 1
  const problem = (node: ts.Node, message: string, nodeId?: string) => {
    problems.push({ line: lineOf(node), message, ...(nodeId !== undefined && { nodeId }) })
  }
  const syntax = (file as unknown as { parseDiagnostics?: ts.DiagnosticWithLocation[] })
    .parseDiagnostics
  for (const diagnostic of syntax ?? []) {
    problems.push({
      line: file.getLineAndCharacterOfPosition(diagnostic.start).line + 1,
      message: ts.flattenDiagnosticMessageText(diagnostic.messageText, ' '),
    })
  }
  if (problems.length > 0) return { ok: false, problems }

  /** The helper an imported name stands for. */
  const helpers = new Map<string, string>()
  /** The file an imported step's name stands for, as a path in the folder. */
  const stepFiles = new Map<string, string>()
  const imported: Record<string, string> = {}
  let config: ts.ObjectLiteralExpression | undefined
  for (const statement of file.statements) {
    if (ts.isImportDeclaration(statement)) {
      const from = ts.isStringLiteral(statement.moduleSpecifier)
        ? statement.moduleSpecifier.text
        : ''
      const clause = statement.importClause
      if (clause?.isTypeOnly) continue
      const named = clause?.namedBindings
      // A step's code: `import chargeOrder from './steps/charge-order'`. Only its path is read.
      if (from.startsWith('./') && clause?.name && !named && !from.split('/').includes('..')) {
        const path = from.slice(2)
        stepFiles.set(clause.name.text, /\.[cm]?[jt]sx?$/.test(path) ? path : `${path}.ts`)
        continue
      }
      if (
        from !== WORKFLOW_MODULE ||
        !clause ||
        clause.name ||
        !named ||
        !ts.isNamedImports(named)
      ) {
        problem(
          statement,
          `This file can import only helpers (import { step } from '${WORKFLOW_MODULE}') and the code of steps (import chargeOrder from './steps/charge-order')`,
        )
        continue
      }
      for (const element of named.elements) {
        if (!element.isTypeOnly) {
          helpers.set(element.name.text, (element.propertyName ?? element.name).text)
        }
      }
      continue
    }
    const exported = ts.isExportAssignment(statement) && !statement.isExportEquals
    const made = exported ? unwrap(statement.expression) : undefined
    const first = made && ts.isCallExpression(made) ? made.arguments[0] : undefined
    if (
      made &&
      ts.isCallExpression(made) &&
      ts.isIdentifier(made.expression) &&
      helpers.get(made.expression.text) === DEFINE &&
      made.arguments.length === 1 &&
      first &&
      ts.isObjectLiteralExpression(unwrap(first)) &&
      !config
    ) {
      config = unwrap(first) as ts.ObjectLiteralExpression
      continue
    }
    if (ts.isTypeAliasDeclaration(statement) || ts.isInterfaceDeclaration(statement)) continue
    problem(
      statement,
      `This file can hold only its import and one \`export default ${DEFINE}({ … })\`. The CLI reads it but never runs it`,
    )
  }
  if (!config) {
    if (problems.length === 0) {
      problems.push({ line: 1, message: `This file needs \`export default ${DEFINE}({ … })\`` })
    }
    return { ok: false, problems }
  }

  const nodes: LocalNode[] = []
  const settings: Record<string, NodeSpan> = {}
  const edges: FlowEdge[] = []
  const ids = new Set<string>()
  /** What a node with no provider of its own has: the runtime's, once the settings are read. */
  const usual = { provider: DEFAULT_PROVIDER }

  function guarded<T>(read: () => T, nodeId?: string): T | undefined {
    try {
      return read()
    } catch (error) {
      if (!(error instanceof Unreadable)) throw error
      problem(error.node, error.message, nodeId)
      return undefined
    }
  }

  /** A node call: the node it makes, with its paths and options still as written. */
  function nodeOf(expression: ts.Expression): {
    node: LocalNode
    rest: ts.Expression[]
    at: ts.CallExpression
  } | null {
    const made = unwrap(expression)
    const helper =
      ts.isCallExpression(made) && ts.isIdentifier(made.expression)
        ? helpers.get(made.expression.text)
        : undefined
    if (!ts.isCallExpression(made) || helper === undefined || helper === DEFINE || helper === END) {
      problem(
        made,
        `Write each node with a helper imported from '${WORKFLOW_MODULE}', such as step('id', { … })`,
      )
      return null
    }
    const known = Object.hasOwn(TYPE_OF_HELPER, helper) ? TYPE_OF_HELPER[helper]! : undefined
    if (known === undefined && helper !== ANY_NODE) {
      problem(made, `“${helper}” isn’t a helper in '${WORKFLOW_MODULE}'`)
      return null
    }
    const args = [...made.arguments]
    const text = (one: ts.Expression | undefined): string | null => {
      const value = one && unwrap(one)
      return value && (ts.isStringLiteral(value) || ts.isNoSubstitutionTemplateLiteral(value))
        ? value.text
        : null
    }
    const type = known ?? text(args.shift())
    const id = text(args.shift())
    if (type === null || type === '' || id === null || id === '') {
      problem(
        made,
        known === undefined
          ? `Write this as node('<type>', '<id>', { … }), with the type and id in quotes`
          : `Write this as ${helper}('<id>', { … }), with the id in quotes`,
      )
      return null
    }
    if (ids.has(id)) {
      problem(made, `Two nodes have the id “${id}”`, id)
      return null
    }
    ids.add(id)
    const written = args.shift()
    const object = written && unwrap(written)
    if (object && !ts.isObjectLiteralExpression(object)) {
      problem(object, `Write the node’s settings as an object: { name: '…' }`, id)
      return null
    }
    const read = object
      ? guarded(
          () =>
            properties(object).map(([name, value]): [string, unknown] => {
              const written = unwrap(value)
              if (name !== 'code' || !ts.isIdentifier(written)) return [name, plain(value)]
              const path = stepFiles.get(written.text)
              if (path === undefined) {
                throw new Unreadable(
                  written,
                  `“${written.text}” isn’t imported. Add its file at the top: import ${written.text} from './steps/<file>'`,
                )
              }
              imported[id] = written.text
              return [name, `./${path}`]
            }),
          id,
        )
      : []
    if (read === undefined) return null
    if (object) settings[id] = { start: object.getStart(file), end: object.getEnd() }
    const own: Record<string, unknown> = {}
    const inputs: Record<string, unknown> = {}
    let more: Record<string, unknown> = {}
    for (const [name, value] of read) {
      if (name === 'inputs') {
        if (typeof value !== 'object' || value === null || Array.isArray(value)) {
          problem(object!, '“inputs” must be an object: { … }', id)
          return null
        }
        const { $node, ...clash } = value as Record<string, unknown>
        Object.assign(inputs, clash)
        if (typeof $node === 'object' && $node !== null && !Array.isArray($node)) {
          // Only what the helper has no place for: never the node's id, type, code or inputs.
          more = Object.fromEntries(
            Object.entries($node).filter(([field]) => !NODE_OWN_FIELDS.has(field)),
          )
        }
      } else if (isNodeKey(name)) own[name] = value
      else inputs[name] = value
    }
    if (typeof own.name !== 'string') {
      problem(object ?? made, `This node needs a name, such as name: 'Fetch order'`, id)
      return null
    }
    const code = own.code
    if (code !== undefined && (typeof code !== 'string' || !code.startsWith('./'))) {
      problem(
        object!,
        `“code” must be the step’s imported code, or the path of its file, such as './steps/${id}.ts'`,
        id,
      )
      return null
    }
    const version = own.version ?? (isBuiltinNodeType(type) ? BUILTIN_VERSION : undefined)
    if (typeof version !== 'string') {
      problem(object ?? made, `This node needs a version, such as version: '1.0.0'`, id)
      return null
    }
    const ownProvider = own.provider === undefined ? usual.provider : own.provider
    const node = {
      id,
      type,
      name: own.name,
      version,
      ...(typeof ownProvider === 'string' && { provider: ownProvider }),
      ...(own.config !== undefined && { config: own.config }),
      ...more,
      ...(typeof code === 'string' && { code: code.slice(2) }),
      inputs,
    } as LocalNode
    nodes.push(node)
    return { node, rest: args, at: made }
  }

  function connect(ends: readonly LooseEnd[], target: string): void {
    for (const end of ends) {
      edges.push({ source: end.id, target, ...(end.label !== undefined && { label: end.label }) })
    }
  }

  let entry: string | undefined

  function list(expression: ts.Expression, into: readonly LooseEnd[]): LooseEnd[] {
    const items = unwrap(expression)
    if (!ts.isArrayLiteralExpression(items)) {
      problem(items, 'Write this as a list of nodes: [ … ]')
      return []
    }
    let ends = [...into]
    for (const element of items.elements) {
      const made = unwrap(element)
      if (
        ts.isCallExpression(made) &&
        ts.isIdentifier(made.expression) &&
        helpers.get(made.expression.text) === END
      ) {
        ends = []
        continue
      }
      const read = nodeOf(element)
      if (!read) continue
      entry ??= read.node.id
      connect(ends, read.node.id)
      ends = item(read)
    }
    return ends
  }

  function item(read: {
    node: LocalNode
    rest: ts.Expression[]
    at: ts.CallExpression
  }): LooseEnd[] {
    const { node, rest } = read
    const container = isArmContainerType(node.type)
    const arms = container ? rest[0] && unwrap(rest[0]) : undefined
    const written = container ? rest[1] : rest[0]
    if (rest.length > (container ? 2 : 1)) {
      problem(rest[container ? 2 : 1]!, 'This node doesn’t take another value here', node.id)
    }
    const opts =
      (written &&
        guarded(() => {
          const value = plain(written)
          if (typeof value !== 'object' || value === null || Array.isArray(value)) {
            throw new Unreadable(written, "Write the options as an object: { then: '…' }")
          }
          return value as Record<string, unknown>
        }, node.id)) ??
      {}
    for (const [name, value] of Object.entries(opts)) {
      if (name !== 'then' && !(container && name === 'join')) {
        problem(written!, `“${name}” isn’t an option of this node`, node.id)
      } else if (name === 'join' && typeof value !== 'boolean') {
        problem(written!, '“join” must be true or false', node.id)
      } else if (
        name === 'then' &&
        typeof value !== 'string' &&
        !(container && (value === null || value === false))
      ) {
        problem(
          written!,
          container
            ? '“then” must be the name of a path, null or false'
            : '“then” must be the name of a path',
          node.id,
        )
      }
    }
    if (!container) {
      return [{ id: node.id, ...(typeof opts.then === 'string' && { label: opts.then }) }]
    }
    const joins = typeof opts.join === 'boolean' ? opts.join : JOIN_BY_DEFAULT.has(node.type)
    const ends: LooseEnd[] = []
    const arm = (label: string | undefined, path: ts.Expression) => {
      const armEnds = list(path, [{ id: node.id, ...(label !== undefined && { label }) }])
      if (joins) ends.push(...armEnds)
    }
    if (arms && ts.isArrayLiteralExpression(arms)) {
      for (const path of arms.elements) arm(undefined, path)
    } else if (arms && ts.isObjectLiteralExpression(arms)) {
      const paths = guarded(() => properties(arms), node.id) ?? []
      for (const [label, path] of paths) arm(label, path)
    } else if (arms) {
      problem(arms, `Write the paths as { name: [ … ] }, or as a list of lists`, node.id)
    }
    const then =
      opts.then === undefined ? (THEN_BY_DEFAULT.has(node.type) ? THEN : false) : opts.then
    if (then === null) ends.push({ id: node.id })
    else if (typeof then === 'string') ends.push({ id: node.id, label: then })
    return ends
  }

  const top: Record<string, unknown> = {}
  let flow: ts.Expression | undefined
  let listed: ts.Expression | undefined
  let joined: ts.Expression | undefined
  const written = guarded(() => properties(config)) ?? []
  for (const [name, value] of written) {
    if (name === 'flow') flow = value
    else if (name === 'nodes') listed = value
    else if (name === 'edges') joined = value
    else {
      const read = guarded(() => plain(value))
      if (read !== undefined) top[name] = read
    }
  }
  for (const [name, value] of Object.entries(USUAL_SETTINGS)) {
    if (top[name] === undefined) top[name] = value
  }
  const runtime = top.runtime as { provider?: unknown } | undefined
  if (typeof runtime?.provider === 'string') usual.provider = runtime.provider
  if (typeof top.name !== 'string')
    problem(config, `The workflow needs a name, such as name: 'Order follow-up'`)

  if (flow) {
    if (listed || joined || top.entry !== undefined) {
      problem(flow, 'Use either “flow”, or “entry”, “nodes” and “edges”, not both')
    }
    list(flow, [])
  } else if (listed) {
    const items = unwrap(listed)
    if (!ts.isArrayLiteralExpression(items))
      problem(items, '“nodes” must be a list of nodes: [ … ]')
    else for (const element of items.elements) nodeOf(element)
    const read = joined ? guarded(() => plain(joined!)) : []
    if (!Array.isArray(read))
      problem(
        joined ?? config,
        "“edges” must be a list of connections: [{ from: '<id>', to: '<id>' }]",
      )
    else {
      for (const edge of read as { from?: unknown; to?: unknown; label?: unknown }[]) {
        if (typeof edge?.from !== 'string' || typeof edge.to !== 'string') {
          problem(joined ?? config, "Write each connection as { from: '<id>', to: '<id>' }")
          continue
        }
        edges.push({
          source: edge.from,
          target: edge.to,
          ...(typeof edge.label === 'string' && { label: edge.label }),
        })
      }
    }
    entry = typeof top.entry === 'string' ? top.entry : undefined
    if (entry === undefined) problem(config, `Say which node runs first: entry: '<id>'`)
  } else {
    problem(config, 'The workflow needs its nodes: flow: [ … ]')
  }
  if (problems.length > 0) return { ok: false, problems }

  const taken = new Set<string>()
  const localEdges = edges.map((edge): LocalEdge => {
    const local = {
      from: edge.source,
      to: edge.target,
      ...(edge.label !== undefined && { label: edge.label }),
    }
    const kept = Object.hasOwn(edgeIds, edgeKey(local)) ? edgeIds[edgeKey(local)]! : undefined
    let id = kept !== undefined && !taken.has(kept) ? kept : `${local.from}-${local.to}`
    for (let count = 2; taken.has(id); count++) id = `${local.from}-${local.to}-${count}`
    taken.add(id)
    return {
      id,
      ...(local.label !== undefined && { label: local.label }),
      from: local.from,
      to: local.to,
    }
  })
  const { name, description, entry: _entry, ...rest } = top
  const nodePlace = new Map(order.map((id, index) => [id, index]))
  const edgePlace = new Map(Object.values(edgeIds).map((id, index) => [id, index]))
  return {
    ok: true,
    value: {
      graph: {
        name: name as string,
        ...(typeof description === 'string' && { description }),
        ...rest,
        entry: entry ?? '',
        nodes: inPlace(nodes, nodePlace),
        edges: inPlace(localEdges, edgePlace),
      } as LocalGraph,
      settings,
      imported,
    },
  }
}

/**
 * The file's text with one node's name and inputs replaced, everything else
 * (other nodes, comments, the order) as it was written. Null when the file
 * can't be read or has no such node.
 */
export function withNodeSettings(
  text: string,
  id: string,
  change: { name: string; inputs: Record<string, unknown> },
): string | null {
  const read = readWorkflowFile(text)
  if (!read.ok) return null
  const node = read.value.graph.nodes.find((one) => one.id === id)
  const span = Object.hasOwn(read.value.settings, id) ? read.value.settings[id] : undefined
  if (!node || !span) return null
  const lineStart = text.lastIndexOf('\n', span.start - 1) + 1
  const pad = /^[ \t]*/.exec(text.slice(lineStart))![0]
  const provider = read.value.graph.runtime?.provider ?? DEFAULT_PROVIDER
  // A step whose code is imported stays written that way.
  const name = Object.hasOwn(read.value.imported, id) ? read.value.imported[id] : undefined
  const imports: StepImports =
    name !== undefined && node.code !== undefined ? new Map([[node.code, name]]) : NO_IMPORTS
  const settings = literal(settingsOf({ ...node, ...change }, provider, imports), pad, true)
  return text.slice(0, span.start) + settings + text.slice(span.end)
}
