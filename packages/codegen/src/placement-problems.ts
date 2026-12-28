import {
  isArmEdgeOf,
  type ValidationError,
  type WorkflowIR,
  type WorkflowNode,
} from '@awaitstep/ir'
import { blockChain, containerArms, type ArmBlock } from './dag.js'

type Graph = Pick<WorkflowIR, 'nodes' | 'edges' | 'entryNodeId' | 'nameStyle'>
type Edge = WorkflowIR['edges'][number]
type Entry = { source: WorkflowNode; outer: WorkflowNode; loop: boolean }

/**
 * Nodes connected inside a container that the generated code would run
 * somewhere else. Only the chain behind a container's arm edge runs in that
 * arm; what the chain stops at (a join of several edges, a fan-out) is
 * emitted at the top level, after the outermost container. That is right
 * when every way through that container reaches the node, as the join of a
 * top-level Parallel's paths, or a node after the merge of a branch with an
 * else path, does. It is not when the node is reached from a loop's body (it
 * would run once, not every round), from only some paths (it would run on
 * the others too, or outside the `try` meant to catch it), or from only one
 * arm of a Parallel (it would wait for the other arms, and run even when its
 * own arm failed). Reported on the misplaced node.
 */
export function placementProblems(ir: Graph): ValidationError[] {
  const arms = containerArms(ir as WorkflowIR)
  const nodes = new Map(ir.nodes.map((node) => [node.id, node]))
  const reachable = reachableFrom(ir)

  // The nodes to judge: emitted at the top level, but entered from inside an
  // arm. Every such edge counts: one from a loop's body, or from a container
  // not every way through reaches it from, is enough to refuse it.
  const entries = new Map<string, Entry[]>()
  for (const edge of ir.edges) {
    const target = nodes.get(edge.target)
    if (!target || arms.has(target.id) || target.id === ir.entryNodeId) continue
    if (!reachable.has(edge.source)) continue
    const owners = blockChain(arms, edge.source).map((block) => nodes.get(block.owner)!)
    if (owners.length === 0) continue
    const loop = owners.find((owner) => owner.type === 'loop')
    const entry = { source: nodes.get(edge.source)!, outer: loop ?? owners[owners.length - 1]!, loop: !!loop } // prettier-ignore
    const list = entries.get(target.id)
    if (list) list.push(entry)
    else entries.set(target.id, [entry])
  }
  if (entries.size === 0) return []

  const always = alwaysReached(ir, nodes, arms, [...entries.keys()])
  const into = new Map<string, Edge[]>()
  for (const edge of ir.edges) {
    if (!reachable.has(edge.source)) continue
    const list = into.get(edge.target)
    if (list) list.push(edge)
    else into.set(edge.target, [edge])
  }
  // A node only one arm of a Parallel leads into belongs in that arm: written
  // after the Parallel, it would wait for the other arms, and run even when
  // its own arm failed before it.
  const oneParallelArm = (targetId: string): Entry | undefined => {
    let shared: Map<string, string> | undefined
    for (const edge of into.get(targetId) ?? []) {
      const here = new Map(
        blockChain(arms, edge.source)
          .filter((block) => nodes.get(block.owner)?.type === 'parallel')
          .map((block) => [block.owner, block.arm]),
      )
      shared = new Map([...(shared ?? here)].filter(([owner, arm]) => here.get(owner) === arm))
      if (shared.size === 0) return undefined
    }
    const owner = shared && [...shared.keys()][0]
    const source = (into.get(targetId) ?? [])[0]?.source
    if (owner === undefined || source === undefined) return undefined
    return { source: nodes.get(source)!, outer: nodes.get(owner)!, loop: false }
  }
  const problems: ValidationError[] = []
  for (const [targetId, list] of entries) {
    const wrong =
      list.find((entry) => entry.loop || !always(entry.outer.id, targetId)) ??
      oneParallelArm(targetId)
    if (!wrong) continue
    const target = nodes.get(targetId)!
    const { source, outer } = wrong
    problems.push({
      path: `nodes.${target.id}.data`,
      nodeId: target.id,
      message: `"${target.name}" is connected inside "${outer.name}" (after "${source.name}"), but would run after it instead. Connect it to one node inside "${outer.name}", or to the "then" connection of the container whose paths it joins.`,
    })
  }
  return problems
}

/**
 * For each node, which of the given targets every run entering it goes on to
 * reach, as one bit per target, worked out in one pass from the end of the
 * graph back (no recursion, so a long chain can't exhaust the stack). Rules
 * that wait on each other (a cycle, or an arm's end falling through to a node
 * that leads back into it) are worked out with the answers still missing read
 * as reaching nothing: such a node is refused, never skipped.
 */
function alwaysReached(
  ir: Graph,
  nodes: Map<string, WorkflowNode>,
  arms: Map<string, ArmBlock>,
  targets: string[],
): (fromId: string, targetId: string) => boolean {
  const words = Math.ceil(targets.length / 32)
  const bitOf = new Map(targets.map((id, index) => [id, index]))
  const out = new Map<string, Edge[]>()
  // Each node's first connection under each label: the one codegen follows.
  const firstUnder = new Map<string, Map<string, string>>()
  for (const edge of ir.edges) {
    const list = out.get(edge.source)
    if (list) list.push(edge)
    else out.set(edge.source, [edge])
    if (edge.label === undefined) continue
    const labels = firstUnder.get(edge.source) ?? new Map<string, string>()
    firstUnder.set(edge.source, labels)
    if (!labels.has(edge.label)) labels.set(edge.label, edge.target)
  }
  const thenOf = (id: string) => firstUnder.get(id)?.get('then')
  // What runs after the end of a node's arm: the nearest container's `then`.
  const fallThrough = (id: string): string | undefined => {
    const passed = new Set<string>()
    for (
      let block = arms.get(id);
      block && !passed.has(block.owner);
      block = arms.get(block.owner)
    ) {
      passed.add(block.owner)
      const then = thenOf(block.owner)
      if (then) return then
    }
    return undefined
  }
  const armTarget = (node: WorkflowNode, label: string) => firstUnder.get(node.id)?.get(label)

  // Each node's rule, over the nodes whose answers it needs.
  type Rule = { node: string; onward?: string; all?: (string | undefined)[]; any?: string[] }
  const rules = new Map<string, Rule>()
  for (const node of ir.nodes) {
    const edges = out.get(node.id) ?? []
    const onward = thenOf(node.id) ?? fallThrough(node.id)
    switch (node.type) {
      case 'branch': {
        // Each path runs its first edge, or nothing; with no else path a run
        // may match none, and then nothing after the branch's paths runs.
        const declared = (node.data.branches ?? []) as { label: string; condition?: string }[]
        const all: (string | undefined)[] = declared.map((b) => armTarget(node, b.label) ?? onward)
        if (!declared.some((b) => (b.condition ?? '').trim() === '')) all.push(onward)
        rules.set(node.id, { node: node.id, onward, all })
        break
      }
      case 'wait_for_event': {
        const pick = (label: string, field: string) =>
          typeof node.data[field] === 'string' && node.data[field]
            ? (node.data[field] as string)
            : armTarget(node, label)
        const ways = [pick('onEvent', 'onEventNode'), pick('onTimeout', 'onTimeoutNode')]
        rules.set(node.id, { node: node.id, onward, all: ways.map((way) => way ?? onward) })
        break
      }
      case 'parallel': {
        // Every path runs: one that reaches it is enough.
        const any = edges.filter((e) => isArmEdgeOf(node.type, e.label)).map((e) => e.target)
        rules.set(node.id, { node: node.id, onward, any })
        break
      }
      case 'try_catch': {
        // The try path may stop part way into the catch path: both must reach it.
        // A finally path doesn't count: after an uncaught throw it runs, but
        // nothing after the try/catch does.
        const tryHead = armTarget(node, 'try')
        const catchHead = armTarget(node, 'catch')
        const all = tryHead === undefined ? [undefined] : catchHead === undefined ? [tryHead] : [tryHead, catchHead] // prettier-ignore
        rules.set(node.id, { node: node.id, onward, all })
        break
      }
      case 'loop':
        rules.set(node.id, { node: node.id, onward })
        break
      default:
        // A plain node runs everything after it; the end of an arm goes on after its container.
        rules.set(
          node.id,
          edges.length === 0
            ? { node: node.id, onward: fallThrough(node.id) }
            : { node: node.id, any: edges.map((e) => e.target) },
        )
    }
  }

  // Order: every node after the nodes its rule reads (Kahn's, from the end).
  const needs = new Map<string, Set<string>>()
  const neededBy = new Map<string, string[]>()
  for (const rule of rules.values()) {
    const deps = new Set<string>()
    for (const id of [rule.onward, ...(rule.all ?? []), ...(rule.any ?? [])]) {
      if (id !== undefined && rules.has(id) && id !== rule.node) deps.add(id)
    }
    needs.set(rule.node, deps)
    for (const dep of deps) {
      const list = neededBy.get(dep)
      if (list) list.push(rule.node)
      else neededBy.set(dep, [rule.node])
    }
  }
  const pending = new Map([...needs].map(([id, deps]) => [id, deps.size]))
  const ready = [...pending].filter(([, count]) => count === 0).map(([id]) => id)
  const bits = new Map<string, Uint32Array>()
  const NONE = new Uint32Array(words)
  const ALL = new Uint32Array(words).fill(0xffffffff)
  // A missing node reaches nothing.
  const of = (id: string | undefined) => (id === undefined ? NONE : (bits.get(id) ?? NONE))
  const order = rules.keys()
  for (;;) {
    if (ready.length === 0) {
      // Stalled on rules that wait on each other: take the next one not worked out.
      let stalled = order.next()
      while (!stalled.done && bits.has(stalled.value)) stalled = order.next()
      if (stalled.done) break
      ready.push(stalled.value)
    }
    const id = ready.pop()!
    if (bits.has(id)) continue
    const rule = rules.get(id)!
    const row = new Uint32Array(words)
    if (rule.all) {
      row.set(ALL)
      for (const way of rule.all) {
        const other = of(way)
        for (let w = 0; w < words; w++) row[w]! &= other[w]!
      }
    }
    for (const id2 of [...(rule.any ?? []), rule.onward]) {
      const other = of(id2)
      for (let w = 0; w < words; w++) row[w]! |= other[w]!
    }
    const own = bitOf.get(id)
    if (own !== undefined) row[own >>> 5]! |= 1 << (own & 31)
    bits.set(id, row)
    for (const next of neededBy.get(id) ?? []) {
      const left = pending.get(next)! - 1
      pending.set(next, left)
      if (left === 0 && !bits.has(next)) ready.push(next)
    }
  }

  return (fromId, targetId) => {
    const row = bits.get(fromId)
    const bit = bitOf.get(targetId)
    return row !== undefined && bit !== undefined && (row[bit >>> 5]! & (1 << (bit & 31))) !== 0
  }
}

function reachableFrom(ir: Pick<WorkflowIR, 'edges' | 'entryNodeId'>): Set<string> {
  const next = new Map<string, string[]>()
  for (const edge of ir.edges) {
    const list = next.get(edge.source)
    if (list) list.push(edge.target)
    else next.set(edge.source, [edge.target])
  }
  const seen = new Set<string>()
  const queue = ir.entryNodeId ? [ir.entryNodeId] : []
  while (queue.length > 0) {
    const id = queue.pop()!
    if (seen.has(id)) continue
    seen.add(id)
    queue.push(...(next.get(id) ?? []))
  }
  return seen
}
