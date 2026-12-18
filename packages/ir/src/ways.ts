/** The graph {@link everyWayMeets} reads: each node, and the connections out of it. */
export interface WayGraph {
  node(id: string): { id: string; type: string; data?: Record<string, unknown> } | undefined
  out(id: string): readonly { target: string; label?: string }[]
}

const WAIT_WAYS: readonly (readonly [label: string, field: string])[] = [
  ['onEvent', 'onEventNode'],
  ['onTimeout', 'onTimeoutNode'],
]

/**
 * Which of `candidates` every run from `startId` that goes on reaches first,
 * so code written after `startId` runs exactly when the canvas says they
 * run. Each kind of node is read the way the generated code runs it: every
 * way through a branch (with no else path, a run may match none and go
 * straight on), both of a wait's, a try path and its catch path, any arm of
 * a parallel (they all run); a loop's body does not count, only its `then`.
 * A way that ends at an Exit leaves before anything after it, so it never
 * counts against a candidate. Worked out for every candidate at once, one
 * bit each, so a container's search costs one pass over its graph.
 */
export function everyWayMeets(
  startId: string,
  candidates: readonly string[],
  graph: WayGraph,
): Set<string> {
  const words = Math.max(1, Math.ceil(candidates.length / 32))
  const bitOf = new Map(candidates.map((id, index) => [id, index]))
  const NONE = new Uint32Array(words)
  const ALL = new Uint32Array(words).fill(0xffffffff)
  const and = (a: Uint32Array, b: Uint32Array) => a.map((word, w) => word & b[w]!)
  const or = (a: Uint32Array, b: Uint32Array) => a.map((word, w) => word | b[w]!)
  // Each bit of a node's answer is fixed, or follows the same bit of what
  // falling off the end of its arm reaches: the rules only AND and OR bits.
  // So two rows per node, worked out with nothing and with everything reached
  // there, give its answer for any arm it sits in, once each.
  const pairs = new Map<string, readonly [Uint32Array, Uint32Array]>()
  // Worked out after everything a node leads to (an explicit stack, so a long
  // path can't run out of call stack); a node on a cycle back to itself reads
  // as reaching nothing there: such a graph is refused elsewhere.
  const NOTHING = [NONE, NONE] as const
  const pair = (id: string) => pairs.get(id) ?? NOTHING
  const reach = (id: string, fall: Uint32Array): Uint32Array => {
    const [none, all] = pair(id)
    return none.map((word, w) => word | (all[w]! & fall[w]!))
  }
  // The nodes a node's `rule` reads, in the order it reads them: kept in step
  // with `rule`, so a cycle cuts where the old recursion cut it.
  const leadsTo = (id: string): string[] => {
    const node = graph.node(id)
    if (!node) return []
    const out = graph.out(id)
    const firstUnder = new Map<string, string>()
    for (const edge of out)
      if (edge.label !== undefined && !firstUnder.has(edge.label))
        firstUnder.set(edge.label, edge.target)
    const reads: string[] = []
    const then = firstUnder.get('then')
    if (then !== undefined) reads.push(then)
    const add = (t: string | undefined) => {
      if (t !== undefined) reads.push(t)
    }
    switch (node.type) {
      case 'branch': {
        const declared = Array.isArray(node.data?.branches) ? node.data.branches : []
        for (const arm of declared as { label?: unknown }[])
          if (typeof arm?.label === 'string') add(firstUnder.get(arm.label))
        break
      }
      case 'wait_for_event':
        for (const [label, field] of WAIT_WAYS) {
          const selected = node.data?.[field]
          add(typeof selected === 'string' && selected !== '' ? selected : firstUnder.get(label))
        }
        break
      case 'parallel':
        for (const edge of out) if (edge.label !== 'then') reads.push(edge.target)
        break
      case 'try_catch': {
        const tryHead = firstUnder.get('try')
        if (tryHead === undefined) break
        reads.push(tryHead)
        add(firstUnder.get('catch'))
        break
      }
      case 'loop':
      case 'break':
        break
      default:
        for (const edge of out) reads.push(edge.target)
    }
    return reads.reverse()
  }
  const solve = (startId: string) => {
    const seen = new Set<string>([startId])
    const stack: { id: string; next: string[] }[] = [{ id: startId, next: leadsTo(startId) }]
    while (stack.length > 0) {
      const top = stack[stack.length - 1]!
      const next = top.next.pop()
      if (next !== undefined) {
        if (!seen.has(next)) {
          seen.add(next)
          stack.push({ id: next, next: leadsTo(next) })
        }
        continue
      }
      stack.pop()
      const rows = [rule(top.id, NONE), rule(top.id, ALL)] as const
      const own = bitOf.get(top.id)
      if (own !== undefined) for (const row of rows) row[own >>> 5]! |= 1 << (own & 31)
      pairs.set(top.id, rows)
    }
  }
  const rule = (id: string, fall: Uint32Array): Uint32Array => {
    const node = graph.node(id)
    if (!node) return new Uint32Array(words)
    const out = graph.out(id)
    const firstUnder = new Map<string, string>()
    for (const edge of out)
      if (edge.label !== undefined && !firstUnder.has(edge.label))
        firstUnder.set(edge.label, edge.target)
    const then = firstUnder.get('then')
    // What runs once this node's arms are done: its `then`, or what its own arm falls into.
    const onward = then === undefined ? fall : reach(then, fall)
    const target = (label: string) => firstUnder.get(label)
    const way = (start: string | undefined) => (start === undefined ? onward : reach(start, onward))
    const every = (ways: Uint32Array[]) => or(ways.reduce(and, ALL), onward)
    switch (node.type) {
      case 'branch': {
        const declared = Array.isArray(node.data?.branches) ? node.data.branches : []
        const arms = declared as { label?: unknown; condition?: unknown }[]
        const ways = arms.map((arm) =>
          typeof arm?.label === 'string' ? way(target(arm.label)) : onward,
        )
        const hasElse = arms.some(
          (arm) => typeof arm?.condition !== 'string' || arm.condition.trim() === '',
        )
        return every(hasElse ? ways : [...ways, onward])
      }
      case 'wait_for_event':
        return every(
          WAIT_WAYS.map(([label, field]) => {
            const selected = node.data?.[field]
            return way(typeof selected === 'string' && selected !== '' ? selected : target(label))
          }),
        )
      case 'parallel':
        return out
          .filter((edge) => edge.label !== 'then')
          .reduce((row, edge) => or(row, reach(edge.target, onward)), onward.slice())
      case 'try_catch': {
        const tryHead = target('try')
        if (tryHead === undefined) return onward.slice()
        const catchHead = target('catch')
        return every(catchHead === undefined ? [way(tryHead)] : [way(tryHead), way(catchHead)])
      }
      case 'loop':
        return onward.slice()
      case 'break':
        return ALL.slice()
      default:
        return out.length === 0
          ? fall.slice()
          : out.reduce((row, edge) => or(row, reach(edge.target, fall)), new Uint32Array(words))
    }
  }
  solve(startId)
  const row = reach(startId, NONE)
  return new Set(candidates.filter((id, index) => (row[index >>> 5]! & (1 << (index & 31))) !== 0))
}
