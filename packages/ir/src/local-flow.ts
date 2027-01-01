import { isArmContainerType, isArmEdgeOf } from './arms.js'

/** A connection as the flow reads and writes it: no id, no sides. */
export interface FlowEdge {
  source: string
  target: string
  label?: string
}

/** The node fields the flow reads. */
export interface FlowNode {
  id: string
  type: string
  name?: string
}

/**
 * One place in a workflow written as a list: a node, with the paths it opens
 * when it is a branch, parallel, try/catch, loop or wait.
 */
export interface FlowStep {
  node: string
  /** The paths it opens, in the order their connections are kept. A path with nothing on it goes straight on. */
  arms?: FlowArm[]
  /**
   * The label of the node's own connection to what follows it in the list.
   * On a node that opens paths: absent when it has no such connection, null
   * when that connection has no label (`then` is the usual one). On any
   * other node the connection is always there, and this is its label if it has one.
   */
  via?: string | null
  /** The ends of its paths lead to what follows it in the list. */
  open?: boolean
}

/** One path of a node that opens paths; a parallel's paths need no label. */
export interface FlowArm {
  label?: string
  items: FlowItem[]
}

/** The path stops here: nothing after it in the lists around it follows on. */
export interface FlowEnd {
  end: true
}

export type FlowItem = FlowStep | FlowEnd

export type FlowResult = { ok: true; flow: FlowItem[] } | { ok: false; reason: string }

function isEnd(item: FlowItem): item is FlowEnd {
  return 'end' in item
}

interface LooseEnd {
  id: string
  label?: string
}

/**
 * The connections a flow stands for, in list order. `typeOf` says what a node
 * is; a node it doesn't know is read as a plain one.
 */
export function edgesOfFlow(
  flow: readonly FlowItem[],
  typeOf: (id: string) => string | undefined,
): { entry: string | null; edges: FlowEdge[] } {
  const edges: FlowEdge[] = []
  function connect(ends: readonly LooseEnd[], target: string): void {
    for (const end of ends) {
      edges.push({ source: end.id, target, ...(end.label !== undefined && { label: end.label }) })
    }
  }
  function list(items: readonly FlowItem[], into: readonly LooseEnd[]): LooseEnd[] {
    let ends = [...into]
    for (const item of items) {
      if (isEnd(item)) {
        ends = []
        continue
      }
      connect(ends, item.node)
      ends = step(item)
    }
    return ends
  }
  function step(item: FlowStep): LooseEnd[] {
    if (!isArmContainerType(typeOf(item.node) ?? '')) {
      return [{ id: item.node, ...(typeof item.via === 'string' && { label: item.via }) }]
    }
    const ends: LooseEnd[] = []
    for (const arm of item.arms ?? []) {
      const armEnds = list(arm.items, [
        { id: item.node, ...(arm.label !== undefined && { label: arm.label }) },
      ])
      if (item.open) ends.push(...armEnds)
    }
    if (item.via !== undefined) {
      ends.push({ id: item.node, ...(item.via !== null && { label: item.via }) })
    }
    return ends
  }
  const first = flow.find((item): item is FlowStep => !isEnd(item))
  list(flow, [])
  return { entry: first?.node ?? null, edges }
}

function edgeKey(edge: FlowEdge): string {
  return JSON.stringify([edge.source, edge.target, edge.label ?? null])
}

/** Whether two sets of connections are the same, whatever their order. */
export function sameFlowEdges(a: readonly FlowEdge[], b: readonly FlowEdge[]): boolean {
  if (a.length !== b.length) return false
  const left = a.map(edgeKey).sort()
  const right = b.map(edgeKey).sort()
  return left.every((key, index) => key === right[index])
}

/**
 * A graph written as a list that opens and closes its paths in order, or why
 * it can't be: the list always stands for exactly the connections given
 * ({@link edgesOfFlow} gives them back), so a graph it can't hold is refused
 * here and never written differently.
 */
export function flowOf(graph: {
  entry: string
  nodes: readonly FlowNode[]
  edges: readonly FlowEdge[]
}): FlowResult {
  const byId = new Map<string, FlowNode>()
  for (const node of graph.nodes) {
    if (byId.has(node.id)) return { ok: false, reason: `two nodes have the id ${node.id}` }
    byId.set(node.id, node)
  }
  const out = new Map<string, FlowEdge[]>(graph.nodes.map((node) => [node.id, []]))
  for (const edge of graph.edges) {
    const from = out.get(edge.source)
    if (!from || !byId.has(edge.target)) {
      return { ok: false, reason: 'a connection names a node that isn’t in the workflow' }
    }
    from.push(edge)
  }
  if (!byId.has(graph.entry)) return { ok: false, reason: 'the workflow has no first node' }
  const said = (id: string): string => `“${byId.get(id)?.name ?? id}”`

  /** Every node a path from `start` gets to, nearest first. */
  function reached(start: string): string[] {
    const seen = new Set<string>()
    const queue = [start]
    for (let head = 0; head < queue.length; head++) {
      const id = queue[head]!
      if (seen.has(id)) continue
      seen.add(id)
      for (const edge of out.get(id) ?? []) queue.push(edge.target)
    }
    return [...seen]
  }

  const used = new Set<string>()
  let failure: string | null = null
  function fail(reason: string): void {
    failure ??= reason
  }

  /** The list from `start` up to a node in `stop`; `met` says it got to one. */
  function sequence(
    start: string | undefined,
    stop: readonly string[],
  ): { items: FlowItem[]; met: boolean } {
    const items: FlowItem[] = []
    let at = start
    while (at !== undefined && !stop.includes(at) && failure === null) {
      const node = byId.get(at)!
      if (used.has(at)) {
        fail(`${said(at)} is reached by paths that don’t open and close in order`)
        break
      }
      used.add(at)
      const edges = out.get(at)!
      if (!isArmContainerType(node.type)) {
        if (edges.length > 1) fail(`${said(at)} leads on to more than one node`)
        const label = edges[0]?.label
        items.push({ node: at, ...(label !== undefined && { via: label }) })
        at = edges[0]?.target
        continue
      }
      const arms = edges.filter((edge) => isArmEdgeOf(node.type, edge.label))
      const rest = edges.filter((edge) => !isArmEdgeOf(node.type, edge.label))
      if (rest.length > 1) fail(`${said(at)} leads on to more than one node`)
      let after: string | undefined = rest[0]?.target
      if (after === undefined && arms.length > 1) {
        const each = arms.map((edge) => new Set(reached(edge.target)))
        after = reached(arms[0]!.target).find((id) => id !== at && each.every((one) => one.has(id)))
      }
      const inner = after === undefined ? stop : [after, ...stop]
      const written = arms.map((edge) => {
        const arm = sequence(edge.target, inner)
        const items: FlowArm = { items: arm.items }
        if (edge.label !== undefined) items.label = edge.label
        return { arm: items, met: arm.met }
      })
      const open = written.some((one) => one.met)
      // A path that stops short, beside ones that go on: say so, or it would go on too.
      if (open) {
        for (const one of written) if (!one.met) one.arm.items.push({ end: true })
      }
      const step: FlowStep = { node: at }
      if (arms.length > 0) step.arms = written.map((one) => one.arm)
      if (rest.length === 1) step.via = rest[0]!.label ?? null
      if (open) step.open = true
      items.push(step)
      if (after === undefined) {
        // Nothing of its own follows: its open paths got to a node an outer list stops at.
        return { items, met: open }
      }
      at = after
    }
    return { items, met: at !== undefined }
  }

  const { items: flow } = sequence(graph.entry, [])
  if (failure !== null) return { ok: false, reason: failure }
  const left = graph.nodes.filter((node) => !used.has(node.id))
  if (left.length > 0) {
    return {
      ok: false,
      reason: `${left.length === 1 ? 'a node isn’t' : `${left.length} nodes aren’t`} reached from the first one: ${left
        .slice(0, 5)
        .map((node) => said(node.id))
        .join(', ')}`,
    }
  }
  const back = edgesOfFlow(flow, (id) => byId.get(id)?.type)
  if (back.entry !== graph.entry || !sameFlowEdges(back.edges, graph.edges)) {
    return { ok: false, reason: 'its paths don’t open and close in order' }
  }
  return { ok: true, flow }
}
