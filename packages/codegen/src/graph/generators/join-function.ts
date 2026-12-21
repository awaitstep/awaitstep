import { alwaysLeaves } from '../../inline-returns.js'
import type { BranchCondition, WorkflowIR, WorkflowNode } from '@awaitstep/ir'
import { childContext, collectChain, type GenerationContext } from '../internal.js'
import {
  armContext,
  indentCode,
  inlineChain,
  joinTarget,
  prepareContainerContext,
  type ContainerContext,
} from './container-utils.js'

type GenerateNode = (node: WorkflowNode, ir: WorkflowIR, ctx?: GenerationContext) => string

/**
 * The node each path of a branch or a wait starts at, as their generators read them ('' for a
 * path with none); null for any other node. A wait's selector fields win over its edges.
 */
export function pathStarts(node: WorkflowNode, containers: ContainerContext): string[] | null {
  const labels = containers.edgeLabels.get(node.id)
  if (node.type === 'branch') {
    const targets = containers.adj.get(node.id) ?? []
    return ((node.data.branches ?? []) as BranchCondition[]).map(
      (branch) => targets.find((target) => labels?.get(target) === branch.label) ?? '',
    )
  }
  if (node.type !== 'wait_for_event') return null
  const targetFor = (label: string, field: string): string => {
    const selected = node.data[field]
    if (typeof selected === 'string' && selected) return selected
    for (const [target, edgeLabel] of labels ?? []) if (edgeLabel === label) return target
    return ''
  }
  return [targetFor('onEvent', 'onEventNode'), targetFor('onTimeout', 'onTimeoutNode')]
}

/**
 * What two or more of a container's paths run next: the node every path meets at, or (with no
 * meeting point) a node two paths both start at. `all` says every path runs it.
 */
function sharedOf(
  containers: ContainerContext,
  containerId: string,
  starts: readonly string[],
): { node: WorkflowNode; all: boolean } | null {
  const filled = starts.filter((start) => start.length > 0)
  const join = joinTarget(containers, containerId, filled)
  if (join) return { node: join, all: true }
  const counts = new Map<string, number>()
  for (const start of filled) counts.set(start, (counts.get(start) ?? 0) + 1)
  const twice = [...counts].find(([, times]) => times > 1)?.[0]
  const node = twice === undefined ? undefined : containers.nodeMap.get(twice)
  return node ? { node, all: false } : null
}

/** Every node written in a join's function rather than in an arm: what paths share. */
export function sharedRunNodes(ir: WorkflowIR): Set<string> {
  const containers = prepareContainerContext(ir)
  const shared = new Set<string>()
  for (const node of ir.nodes) {
    const starts = pathStarts(node, containers)
    const found = starts && sharedOf(containers, node.id, starts)
    if (!found) continue
    for (const member of collectChain(
      found.node.id,
      containers.adj,
      containers.inDegree,
      containers.nodeMap,
      containers.edgeLabels,
      containers.afterOf,
    )) {
      shared.add(member.id)
    }
  }
  return shared
}

/** A branch's or a wait's paths, written: the shared nodes' function (if any) and each path. */
export interface ArmsCode {
  /** The function the paths share; goes right before the `if`. Empty when they share nothing. */
  definition: string
  /** Each path's code, in the order of `starts` ('' for a path with none). */
  arms: string[]
}

/**
 * The code of a branch's or a wait's paths. What two or more of them run next is written once, in
 * a function they call (see `joinFunction`); everything else is written in its own path.
 * `starts` are the paths' first nodes (`pathStarts`); `outer` is what is in scope where the
 * container runs, its own value included when its paths can read it.
 */
export function armsCode(
  node: WorkflowNode,
  ir: WorkflowIR,
  ctx: GenerationContext,
  containers: ContainerContext,
  generateNode: GenerateNode,
  starts: readonly string[],
  outer: readonly string[],
): ArmsCode {
  const shared = sharedOf(containers, node.id, starts)
  const calls = (start: string): boolean =>
    start.length > 0 && shared !== null && (shared.all || start === shared.node.id)
  const lastOf = (start: string): string => {
    if (start === shared?.node.id) return node.id
    const chain = collectChain(
      start,
      containers.adj,
      containers.inDegree,
      containers.nodeMap,
      containers.edgeLabels,
      containers.afterOf,
    )
    return chain[chain.length - 1]?.id ?? start
  }
  const fn = shared
    ? joinFunction(
        shared.node,
        ir,
        ctx,
        containers,
        generateNode,
        starts.filter(calls).map(lastOf),
        outer,
      )
    : undefined
  let caller = 0
  const arms = starts.map((start) => {
    if (!start) return ''
    // A path that starts at the shared nodes runs just them.
    const own = start === shared?.node.id ? '' : inlineChain(start, containers, generateNode, ir, 2)
    const call = fn && calls(start) ? fn.call(caller++) : ''
    return [own, call].filter(Boolean).join('\n')
  })
  // Written last: its parameters are typed from the modules the paths' steps add.
  return { definition: fn?.definition() ?? '', arms }
}

/** Each inline step's own code, read once: whether it always leaves. */
const INLINE_LEAVES = new WeakMap<WorkflowNode, { code: string; leaves: boolean }>()

function inlineStepLeaves(node: WorkflowNode): boolean {
  if (node.type !== 'step' || node.data.inline !== true) return false
  const code = String(node.data.code ?? '')
  const known = INLINE_LEAVES.get(node)
  if (known?.code === code) return known.leaves
  const leaves = alwaysLeaves(code)
  INLINE_LEAVES.set(node, { code, leaves })
  return leaves
}

/**
 * Whether the code written from `start` on always leaves the function it is in, read from the
 * graph as the generator writes it, not from that code: a join's code holds every join after it,
 * so reading it at each join would cost depth × size. A run of nodes leaves when one of them
 * does: an Exit with no condition, an inline step whose own code always leaves, or a branch with
 * a final else whose every path leaves through its own nodes or the shared nodes it calls.
 * Anything else may run on, which only keeps a way on that is never taken.
 */
function chainLeaves(
  start: string,
  containers: ContainerContext,
  known: Map<string, boolean>,
): boolean {
  const cached = known.get(start)
  if (cached !== undefined) return cached
  known.set(start, false)
  const chain = collectChain(
    start,
    containers.adj,
    containers.inDegree,
    containers.nodeMap,
    containers.edgeLabels,
    containers.afterOf,
  )
  const leaves = chain.some((node) => nodeLeaves(node, containers, known))
  known.set(start, leaves)
  return leaves
}

function nodeLeaves(
  node: WorkflowNode,
  containers: ContainerContext,
  known: Map<string, boolean>,
): boolean {
  if (node.type === 'break') {
    const condition = node.data.condition
    return !(typeof condition === 'string' && condition.trim())
  }
  if (node.type !== 'branch') return inlineStepLeaves(node)
  // Written `if … else if … else` only when the one empty condition is the last.
  const conditions = ((node.data.branches ?? []) as BranchCondition[]).map((b) => b.condition)
  if (conditions.length < 2 || conditions.indexOf('') !== conditions.length - 1) return false
  const starts = pathStarts(node, containers) ?? []
  const shared = sharedOf(containers, node.id, starts)
  return starts.every((start) => {
    if (!start) return false
    if (start !== shared?.node.id && chainLeaves(start, containers, known)) return true
    const calls = shared !== null && (shared.all || start === shared.node.id)
    return calls && chainLeaves(shared.node.id, containers, known)
  })
}

interface JoinFunction {
  /** Defines the function; goes right before the `if` whose paths call it. */
  definition(): string
  /** The call that ends path `index` (in the order of `armLasts`). */
  call(index: number): string
}

/**
 * The nodes from a join on, written once as a function the paths call, instead of a copy in every
 * path. What runs before the container is read as it is; a name a path sets for itself and the
 * shared nodes read is passed in, by name in one object, and is `undefined` on a path that
 * doesn't set it.
 *
 * The function's statements leave it, not the body the paths are in: when one can (a `return` in
 * inline code, an Exit), the function ends by returning itself, so anything else it returns means
 * it left early. The path's call then leaves too: it returns that value (the run's output, a
 * parallel path's value), or in a loop's body, where an Exit returns from the function, leaves the
 * loop. When every path through it leaves, nothing follows to mark: the call is the path's
 * `return`, or in a loop's body is followed by `break`.
 *
 * `armLasts` holds each calling path's last node (the container itself for a path that starts at
 * the shared nodes).
 */
function joinFunction(
  join: WorkflowNode,
  ir: WorkflowIR,
  ctx: GenerationContext,
  containers: ContainerContext,
  generateNode: GenerateNode,
  armLasts: readonly string[],
  outer: readonly string[],
): JoinFunction {
  // What each path can pass in: what it adds at the join to the scope before the container (every
  // path has the rest; a whole scope kept for each of many paths would cost paths × names). A
  // shared node sees the first path's scope there plus what the other paths add: what the shared
  // nodes bind themselves is the same on every path, so it is read from the first path only.
  const before = new Set(outer)
  // Each path's context is asked once and let go: one per path, kept together, holds paths × names.
  const firstArm = armLasts.length > 0 ? armContext(ir, ctx, armLasts[0]!, join.id) : undefined
  const passed = armLasts.map((last, i) => {
    const arm = i === 0 ? firstArm! : armContext(ir, ctx, last, join.id)
    return new Set(arm.upstreamVars(join.id).filter((name) => !before.has(name)))
  })
  const first = passed[0] ?? new Set<string>()
  const added = [...new Set(passed.slice(1).flatMap((names) => [...names]))].filter(
    (name) => !first.has(name),
  )
  const known = new Map<string, string[]>()
  const upstreamVars = (nodeId: string): string[] => {
    const own = firstArm?.upstreamVars(nodeId) ?? []
    if (added.length === 0) return own
    let scope = known.get(nodeId)
    if (!scope) known.set(nodeId, (scope = [...new Set([...own, ...added])]))
    return scope
  }
  // `break` can't leave a loop from inside a function: an Exit returns from it instead.
  const breaksLoop = ctx.loopExit?.leave === 'break;'
  const shared: GenerationContext = {
    ...childContext(ctx),
    upstreamVars,
    ...(breaksLoop && { loopExit: { ...ctx.loopExit!, leave: 'return;' } }),
  }
  const body = inlineChain(join.id, containers, generateNode, ir, 2, shared)
  // The names the body mentions, read from its text as it is: a body holds every join nested in
  // it, so blanking its strings and comments at every level would cost depth × size. A name only
  // in a string is passed in for nothing; one the code reads is never missed.
  const mentioned = new Set<string>()
  for (const [word] of body.matchAll(/[A-Za-z_$][\w$]*/g)) mentioned.add(word)
  // A path's value nothing reads has no `const` (the read check sees what the body's code
  // reads, not a name only in one of its strings), so it is never passed.
  const declared = (name: string): boolean => {
    const id = nodeOfVar(ir, ctx).get(name)
    return id === undefined || (shared.isOutputConsumed?.(id) ?? true)
  }
  const params = upstreamVars(join.id).filter(
    (name) => !before.has(name) && mentioned.has(name) && declared(name),
  )
  const name = `$$join_${ctx.varName(join.id)}`
  const leavesEarly = mentioned.has('return')
  // Every path through it leaves (each arm of a last branch ends the run): there is no carrying on
  // after it to mark, so its value is the path's.
  const leavesAlways = leavesEarly && chainLeaves(join.id, containers, new Map())
  // Typed where the code is a bundle's TypeScript (its step modules imported): a module step's
  // value as its module gives it, anything else as `any`. A path without the name leaves it out.
  const typeOf = (param: string): string => {
    const binding = `$${param}`
    const optional = passed.every((names) => names.has(param)) ? '' : '?'
    if (!ctx.files.some((file) => file.binding === binding)) return `${param}${optional}: any`
    return `${param}${optional}: Awaited<ReturnType<typeof ${binding}>>`
  }
  return {
    definition() {
      // One object of named values: each path's call names only what it has, so the calls grow
      // with what the paths bind, not with paths × names.
      const names = params.join(', ')
      const typed = ctx.emitModules ? `: { ${params.map(typeOf).join('; ')} }` : ''
      const list = params.length === 0 ? '' : `{ ${names} }${typed}`
      const end = leavesEarly && !leavesAlways ? `\n  return ${name};` : ''
      return `const ${name} = async (${list}) => {\n${body}${end}\n};`
    },
    call(index) {
      const has = passed[index]
      const given = params.filter((param) => has?.has(param))
      const args = params.length === 0 ? '' : given.length === 0 ? '{}' : `{ ${given.join(', ')} }`
      const call = `await ${name}(${args})`
      if (!leavesEarly) return indentCode(`${call};`, 2)
      if (leavesAlways) return indentCode(breaksLoop ? `${call};\nbreak;` : `return ${call};`, 2)
      const result = `$$left_${ctx.varName(join.id)}`
      const leave = breaksLoop ? 'break;' : `return ${result};`
      return indentCode(`const ${result} = ${call};\nif (${result} !== ${name}) ${leave}`, 2)
    },
  }
}

const NODE_OF_VAR = new WeakMap<WorkflowIR, Map<string, string>>()

/** Variable name → node id, per graph: a join asks it for each name it may pass. */
function nodeOfVar(ir: WorkflowIR, ctx: GenerationContext): Map<string, string> {
  let map = NODE_OF_VAR.get(ir)
  if (!map) NODE_OF_VAR.set(ir, (map = new Map(ir.nodes.map((n) => [ctx.varName(n.id), n.id]))))
  return map
}
