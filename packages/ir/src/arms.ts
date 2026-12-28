import type { ArtifactIR, ValidationError } from './types.js'
import { everyWayMeets } from './ways.js'

/** Nodes whose arms run as blocks of their own: the containers and a wait. */
const ARM_CONTAINER_TYPES: ReadonlySet<string> = new Set([
  'branch',
  'parallel',
  'try_catch',
  'loop',
  'wait_for_event',
])

const LABELLED_ARMS: Readonly<Record<string, ReadonlySet<string>>> = {
  loop: new Set(['body']),
  try_catch: new Set(['try', 'catch', 'finally']),
  wait_for_event: new Set(['onEvent', 'onTimeout']),
}

/** The label of the edge a block continues on once its arms are done. */
export const CONTINUE_LABEL = 'then'

/** The wait's arms are stored twice: as labelled edges and as these fields. */
export const WAIT_ARM_FIELDS: Readonly<Record<string, 'onEventNode' | 'onTimeoutNode'>> = {
  onEvent: 'onEventNode',
  onTimeout: 'onTimeoutNode',
}

/** Whether nodes of `type` open arms: a branch, parallel, try/catch, loop or wait. */
export function isArmContainerType(type: string): boolean {
  return ARM_CONTAINER_TYPES.has(type)
}

/**
 * The fixed arm labels of a type with named arms (loop, try/catch, wait), or
 * undefined: a branch or parallel takes any non-`then` label as an arm.
 */
export function labelledArmsOf(type: string): ReadonlySet<string> | undefined {
  return Object.hasOwn(LABELLED_ARMS, type) ? LABELLED_ARMS[type] : undefined
}

/**
 * Whether an edge leaving a node of `type` with `label` starts one of its
 * arms: a loop's body, a try/catch's try/catch/finally, a wait's
 * onEvent/onTimeout, and any non-`then` edge of a branch or parallel.
 * A `then` edge is the container's way on, not an arm.
 */
export function isArmEdgeOf(type: string, label: string | undefined): boolean {
  if (!ARM_CONTAINER_TYPES.has(type)) return false
  const labelled = labelledArmsOf(type)
  if (labelled) return labelled.has(label ?? '')
  return label !== CONTINUE_LABEL
}

/**
 * A place a new node can start on a branching node with nothing there yet:
 * an arm (`label` names it; null is a new unlabelled arm of a parallel) or, with `then`, the way on after the block.
 */
export interface OpenArmSlot {
  label: string | null
}

/**
 * The slots of a branching node that have nothing in them: each missing
 * named arm (a loop's body, a try/catch's try/catch/finally, a wait's
 * onEvent/onTimeout, a branch condition with no connection), a new arm for a
 * parallel (it takes any number), and `then` when nothing follows
 * the block (for a wait: what runs once either arm is done).
 *
 * A wait's arm counts as filled when its selector field names a node that
 * exists, even with no edge: the generated code follows the field.
 */
export function openArmSlots(
  node: { type: string; data: Record<string, unknown> },
  outgoing: readonly { label?: string }[],
  hasNode: (id: string) => boolean,
): OpenArmSlot[] {
  if (!ARM_CONTAINER_TYPES.has(node.type)) return []
  const used = new Set(outgoing.map((edge) => edge.label ?? ''))
  const slots: OpenArmSlot[] = []
  if (node.type === 'wait_for_event') {
    for (const [label, field] of Object.entries(WAIT_ARM_FIELDS)) {
      const selected = node.data[field]
      const viaField = typeof selected === 'string' && selected !== '' && hasNode(selected)
      if (!used.has(label) && !viaField) slots.push({ label })
    }
    if (!used.has(CONTINUE_LABEL)) slots.push({ label: CONTINUE_LABEL })
    return slots
  }
  const named =
    node.type === 'branch'
      ? branchLabels(node.data)
      : node.type === 'parallel'
        ? []
        : [...(labelledArmsOf(node.type) ?? [])]
  for (const label of named) if (!used.has(label)) slots.push({ label })
  if (node.type === 'parallel') slots.push({ label: null })
  if (!used.has(CONTINUE_LABEL)) slots.push({ label: CONTINUE_LABEL })
  return slots
}

/**
 * Whether a wait's arm edge disagrees with its field: the field names some
 * other node that exists. The generated code follows the field, so nothing
 * placed on that edge would run; Code offers no splice there.
 */
export function waitArmEdgeOverridden(
  node: { type: string; data: Record<string, unknown> },
  edge: { label?: string; target: string },
  hasNode: (id: string) => boolean,
): boolean {
  if (node.type !== 'wait_for_event' || edge.label === undefined) return false
  const field = Object.hasOwn(WAIT_ARM_FIELDS, edge.label) ? WAIT_ARM_FIELDS[edge.label] : undefined
  if (field === undefined) return false
  const selected = node.data[field]
  return (
    typeof selected === 'string' && selected !== '' && selected !== edge.target && hasNode(selected)
  )
}

/**
 * The wait with each arm field that names `target` cleared — only the arm
 * `label` names, when given. For an arm edge deleted, or its node removed:
 * a field left behind would keep running a node no longer on that arm.
 * Any other node comes back as is.
 */
export function withoutWaitArmTo<T extends { type: string; data: Record<string, unknown> }>(
  node: T,
  target: string,
  label?: string,
): T {
  if (node.type !== 'wait_for_event') return node
  let data: Record<string, unknown> | null = null
  for (const [armLabel, field] of Object.entries(WAIT_ARM_FIELDS)) {
    if (label !== undefined && armLabel !== label) continue
    if (node.data[field] !== target) continue
    data = { ...(data ?? node.data), [field]: '' }
  }
  return data === null ? node : { ...node, data }
}

/** A branch's condition labels, in order, each once. */
export function branchLabels(data: Record<string, unknown>): string[] {
  const branches = Array.isArray(data.branches) ? data.branches : []
  const labels: string[] = []
  for (const branch of branches) {
    const label = (branch as { label?: unknown } | null)?.label
    if (typeof label === 'string' && label !== '' && label !== CONTINUE_LABEL) {
      if (!labels.includes(label)) labels.push(label)
    }
  }
  return labels
}

/** At most this many arm errors are listed; the rest are counted in one more. */
const SHOWN_ARM_ERRORS = 50
/** A label longer than this is cut in the message: labels have no length limit. */
const SHOWN_LABEL_LENGTH = 40

/**
 * An arm whose first node is also reached another way. Generated code runs
 * an arm's first node inside that arm, so the node would run on that arm
 * only and the other paths into it would skip it.
 *
 * One error per container and node, however many of its edges lead there,
 * and at most {@link SHOWN_ARM_ERRORS} of them, so a refusal never answers
 * with more than the request sent.
 */
export function validateArmsIntoJoins(ir: Pick<ArtifactIR, 'nodes' | 'edges'>): ValidationError[] {
  const index = armIndex(ir.nodes, ir.edges)
  const errors: ValidationError[] = []
  const reported = new Set<string>()
  let unlisted = 0
  // A wait's arm set by its field alone runs its node as an arm connection would.
  const fieldArms = index.fieldArms.map((arm) => ({
    id: `${arm.source}.${arm.field}`,
    source: arm.source,
    target: arm.target,
    label: arm.label,
    path: `nodes.${arm.source}.data.${arm.field}`,
  }))
  const edgeArms = ir.edges.map((edge) => ({ ...edge, path: `edges.${edge.id}` }))
  for (const edge of [...edgeArms, ...fieldArms]) {
    const container = index.byId.get(edge.source)
    const target = index.byId.get(edge.target)
    if (!container || !target || edge.source === edge.target) continue
    if (!isArmEdgeOf(container.type, edge.label)) continue
    if ((index.entries.get(edge.target) ?? 0) < 2) continue
    if (index.mergesAt(container.id, edge.target)) continue
    const pair = JSON.stringify([container.id, target.id])
    if (reported.has(pair)) continue
    reported.add(pair)
    if (errors.length >= SHOWN_ARM_ERRORS) {
      unlisted++
      continue
    }
    errors.push({
      path: edge.path,
      message: `${container.name}’s ${armName(edge.label)} leads straight into ${target.name}, which another path also reaches. Add a node between them first.`,
      nodeId: container.id,
    })
  }
  if (unlisted > 0) {
    errors.push({
      path: 'edges',
      message: `${unlisted} more paths lead straight into a node another path also reaches.`,
    })
  }
  return errors
}

/**
 * For every branch and wait whose arms meet at a node one of them leads
 * straight into, that node, by container id. Generated code runs it inside
 * each arm; the Steps list shows it as that arm. One pass over the graph.
 */
export function armMergeTargets(
  nodes: readonly ArmNode[],
  edges: readonly ArmEdge[],
): Map<string, string> {
  const index = armIndex(nodes, edges)
  const merges = new Map<string, string>()
  for (const [containerId, arms] of index.arms) {
    for (const target of arms) {
      if ((index.entries.get(target) ?? 0) < 2) continue
      if (index.mergesAt(containerId, target)) {
        merges.set(containerId, target)
        break
      }
    }
  }
  return merges
}

/** Where a branch's or wait's arms meet, and whether an arm leads straight there. */
export interface ArmJoin {
  join: string
  /** An arm leads straight into the join (its own row sits under that arm). */
  straight: boolean
}

/**
 * For every branch and wait whose arms all meet at one node, that node, by
 * container id, the way codegen's `joinTarget` picks it: a node at least two
 * connections lead into that every arm reaches, by leading straight into it
 * or by its chain's last node connecting to it; of two such, the one an arm
 * leads straight into. Generated code runs the join at the end of each arm
 * (one function every arm calls), so a view lists it under each arm. One pass over the graph.
 */
export function armJoins(
  nodes: readonly ArmNode[],
  edges: readonly ArmEdge[],
): Map<string, ArmJoin> {
  const index = armIndex(nodes, edges)
  const joins = new Map<string, ArmJoin>()
  for (const [containerId, arms] of index.arms) {
    const join = index.joinOf(containerId)
    if (join !== null) joins.set(containerId, { join, straight: arms.has(join) })
  }
  return joins
}

/** The node fields the arm rules read: a wait's arm fields win over its edges, as codegen reads them. */
export interface ArmNode {
  id: string
  type: string
  name?: string
  data?: Record<string, unknown>
}

export interface ArmEdge {
  source: string
  target: string
  label?: string
}

/**
 * Whether every run of a branch or a wait takes one of its arms, each with a
 * node to run, given the labels of the connections leaving it: a wait always
 * takes one of its two, a branch only with an else path and no arm left
 * empty. Otherwise a run can go straight on to the container's `then`.
 */
export function takesAnArmEveryRun(
  node: ArmNode,
  labels: ReadonlySet<string | undefined>,
): boolean {
  if (node.type === 'wait_for_event') {
    const filled = (label: string, field: string): boolean =>
      (typeof node.data?.[field] === 'string' && node.data[field] !== '') || labels.has(label)
    return (
      filled('onEvent', WAIT_ARM_FIELDS.onEvent!) && filled('onTimeout', WAIT_ARM_FIELDS.onTimeout!)
    )
  }
  if (node.type !== 'branch') return false
  const branches = Array.isArray(node.data?.branches) ? node.data.branches : []
  const arms = branches as { label?: unknown; condition?: unknown }[]
  return (
    arms.some((arm) => typeof arm?.condition !== 'string' || arm.condition.trim() === '') &&
    arms.every((arm) => typeof arm?.label === 'string' && labels.has(arm.label))
  )
}

/** How {@link onlyArmsLeadInto} reads the graph: the connections into a node, and the nodes after one. */
export interface ArmGraph {
  into(id: string): readonly ArmEdge[]
  after(id: string): readonly string[]
}

/**
 * Whether nothing but a branch's or a wait's arms leads into `join`, so it is
 * theirs to run: every connection into it is one of the container's arm
 * edges, or comes from a node inside the arms (one only the arms lead to, at
 * any depth: the way on from a block in an arm counts), or is the
 * container's own `then` when every run takes an arm. A node another path
 * also leads to (an outer branch's other arm, the container's `then` when a
 * run can skip its arms) runs on that path too: written in the arms, it
 * would be skipped there.
 */
export function onlyArmsLeadInto(
  container: ArmNode,
  armStarts: readonly string[],
  join: string,
  graph: ArmGraph,
): boolean {
  const starts = new Set(armStarts.filter((start) => start !== '' && start !== join))
  // What the arms reach before the join, then less what anything else leads into, until it holds.
  const inside = new Set<string>()
  const queue = [...starts]
  while (queue.length > 0) {
    const id = queue.pop()!
    if (inside.has(id) || id === join || id === container.id) continue
    inside.add(id)
    queue.push(...graph.after(id))
  }
  const fromArms = (edge: ArmEdge, target: string): boolean =>
    edge.source === container.id
      ? edge.label !== CONTINUE_LABEL && starts.has(target)
      : inside.has(edge.source)
  for (let changed = true; changed;) {
    changed = false
    for (const id of inside) {
      if (graph.into(id).every((edge) => fromArms(edge, id))) continue
      inside.delete(id)
      changed = true
    }
  }
  let ownThen: boolean | undefined
  return graph.into(join).every((edge) => {
    if (edge.source !== container.id) return inside.has(edge.source)
    if (edge.label !== CONTINUE_LABEL) return true
    // Its own `then` there counts when every run takes an arm, and so has run the merge already.
    ownThen ??= takesAnArmEveryRun(
      container,
      new Set(
        graph.after(container.id).flatMap((next) =>
          graph
            .into(next)
            .filter((e) => e.source === container.id)
            .map((e) => e.label),
        ),
      ),
    )
    return ownThen
  })
}

/** Containers whose generated code runs the node their arms meet at from each arm. */
const MERGES_INTO_ARMS: ReadonlySet<string> = new Set(['branch', 'wait_for_event'])

interface ArmIndex {
  byId: Map<string, ArmNode & { name: string }>
  inDegree: Map<string, number>
  /** Each branch's and wait's arm targets (a wait's fields first). */
  arms: Map<string, Set<string>>
  /** Ways into each node as generated code runs them: connections, plus field-only wait arms. */
  entries: Map<string, number>
  /** A wait's arms set only by its field, with no connection under that label to the node. */
  fieldArms: { source: string; target: string; label: string; field: string }[]
  mergesAt(containerId: string, join: string): boolean
  /** Where the container's arms meet as codegen's `joinTarget` judges it, or null. */
  joinOf(containerId: string): string | null
  /** The node the container's ways meet at after it, run right after it in its own block, or null. */
  afterOf(containerId: string): string | null
}

/** Containers whose ways can meet at a node after them: all but a loop, whose body runs per round. */
const MEETS_AFTER: ReadonlySet<string> = new Set([
  'branch',
  'parallel',
  'try_catch',
  'wait_for_event',
])

/**
 * Where each container's ways meet after it, by container id: the node that
 * goes on its block right after it, as if its `then` led there. Generated
 * code writes it after the container in the same arm, and the Steps list
 * shows it there. Read lazily, each container once.
 */
export function afterJoinsOf(
  nodes: readonly ArmNode[],
  edges: readonly ArmEdge[],
): (containerId: string) => string | null {
  return armIndex(nodes, edges).afterOf
}

/**
 * The graph read once for the arm rules: in-degrees, connections out of each
 * node, each container's arms, and — lazily, each computed once — where each
 * arm's chain ends, followed the way codegen's `collectChain` follows it:
 * through a node with one connection into a node only it reaches, and
 * through a block only by its `then`.
 */
function armIndex(nodes: readonly ArmNode[], edges: readonly ArmEdge[]): ArmIndex {
  const byId = new Map(nodes.map((node) => [node.id, { ...node, name: node.name ?? node.id }]))
  const inDegree = new Map<string, number>()
  const outgoing = new Map<string, ArmEdge[]>()
  const incoming = new Map<string, ArmEdge[]>()
  for (const edge of edges) {
    if (edge.source === edge.target) continue
    inDegree.set(edge.target, (inDegree.get(edge.target) ?? 0) + 1)
    const out = outgoing.get(edge.source)
    if (out) out.push(edge)
    else outgoing.set(edge.source, [edge])
    const into = incoming.get(edge.target)
    if (into) into.push(edge)
    else incoming.set(edge.target, [edge])
  }
  const arms = new Map<string, Set<string>>()
  const fieldArms: ArmIndex['fieldArms'] = []
  // Ways into a node as the generated code runs them: its connections, and a
  // wait's arm that runs it by its field alone.
  const entries = new Map(inDegree)
  for (const node of byId.values()) {
    if (!MERGES_INTO_ARMS.has(node.type)) continue
    const out = outgoing.get(node.id) ?? []
    const targets = new Set<string>()
    if (node.type === 'wait_for_event') {
      // Codegen follows a set field even to a node that is gone (that arm
      // then runs nothing), so a field always wins here too.
      for (const [label, field] of Object.entries(WAIT_ARM_FIELDS)) {
        const selected = node.data?.[field]
        const viaField = typeof selected === 'string' && selected !== '' ? selected : undefined
        const target = viaField ?? out.find((edge) => edge.label === label)?.target
        if (target) targets.add(target)
        const fieldOnly =
          viaField !== undefined &&
          byId.has(viaField) &&
          viaField !== node.id &&
          !out.some((edge) => edge.label === label && edge.target === viaField)
        if (fieldOnly) {
          fieldArms.push({ source: node.id, target: viaField, label, field })
          entries.set(viaField, (entries.get(viaField) ?? 0) + 1)
        }
      }
    } else {
      // A branch's arms are its conditions, each the first connection under
      // its label, as codegen reads them: a connection under any other label
      // runs nowhere.
      const branches = Array.isArray(node.data?.branches) ? node.data.branches : []
      const firstUnder = new Map<string, string>()
      for (const edge of out)
        if (edge.label !== undefined && !firstUnder.has(edge.label))
          firstUnder.set(edge.label, edge.target)
      for (const branch of branches) {
        const label = (branch as { label?: unknown } | null)?.label
        if (typeof label !== 'string') continue
        const target = firstUnder.get(label)
        if (target) targets.add(target)
      }
    }
    arms.set(node.id, targets)
  }

  const graph: ArmGraph = {
    into: (id) => incoming.get(id) ?? [],
    after: (id) => (outgoing.get(id) ?? []).map((edge) => edge.target),
  }
  const ends = new Map<string, string>()
  const chainEnd = (start: string): string => {
    const known = ends.get(start)
    if (known !== undefined) return known
    const onPath = new Set<string>()
    // Where the containers passed meet after them: the chain runs on into those, past a join.
    const owed = new Set<string>()
    let current = start
    for (;;) {
      onPath.add(current)
      const node = byId.get(current)
      const out = outgoing.get(current) ?? []
      let next: string | undefined
      if (node && isArmContainerType(node.type)) {
        const after = afterOf(current)
        if (after !== null) owed.add(after)
        next = out.find((edge) => edge.label === CONTINUE_LABEL)?.target
        // Only with no `then` of its own: a `then` path runs first, and leads on to the node itself.
        if (next === undefined) next = after ?? undefined
      } else if (out.length === 1) {
        next = out[0]!.target
      }
      if (next === undefined || onPath.has(next)) break
      if ((inDegree.get(next) ?? 0) !== 1 && !owed.has(next)) break
      current = next
    }
    ends.set(start, current)
    return current
  }

  const wayGraph = {
    node: (id: string) => byId.get(id),
    out: (id: string) => (outgoing.get(id) ?? []) as { target: string; label?: string }[],
  }
  const afters = new Map<string, string | null>()
  const afterOf = (containerId: string): string | null => {
    const known = afters.get(containerId)
    if (known !== undefined) return known
    // Asked again while being worked out (only a cycle does that): no join.
    afters.set(containerId, null)
    const found = findAfter(containerId)
    afters.set(containerId, found)
    return found
  }
  const findAfter = (containerId: string): string | null => {
    const container = byId.get(containerId)
    if (!container || !MEETS_AFTER.has(container.type)) return null
    const out = outgoing.get(containerId) ?? []
    const then = out.find((edge) => edge.label === CONTINUE_LABEL)?.target
    // Arms that run their merge themselves have nothing left to meet, unless a `then` path follows.
    const ownMerge = MERGES_INTO_ARMS.has(container.type) ? index.joinOf(containerId) : null
    if (ownMerge !== null && (then === undefined || then === ownMerge)) return null
    const armStarts = afterStarts(container, out, arms.get(containerId))
    if (armStarts.length === 0) return null
    // The ways run on into the `then` path, so a node they meet at may sit after it too.
    const starts = then === undefined ? armStarts : [...armStarts, then]
    const region = waysRegion(containerId, starts, incoming, outgoing)
    // Every connection into it comes from these ways, or is the container's own `then`.
    const onlyTheseEnter = (join: string): boolean =>
      (incoming.get(join) ?? []).every((edge) =>
        edge.source === containerId ? edge.label === CONTINUE_LABEL : region.has(edge.source),
      ) && fieldArms.every((arm) => arm.target !== join || arm.source === containerId)
    // A node an arm leads straight into is that arm's own: the container's code runs it there.
    const fits = (join: string): boolean =>
      !armStarts.includes(join) &&
      join !== ownMerge &&
      (entries.get(join) ?? 0) >= 2 &&
      onlyTheseEnter(join)
    const candidates = then === undefined ? afterArms() : afterThen(then)
    if (candidates.length === 0) return null
    const meetAll = everyWayMeets(containerId, candidates, wayGraph)
    const meetThen = then === undefined ? null : everyWayMeets(then, candidates, wayGraph)
    return (
      candidates.find(
        (join) => meetAll.has(join) && (meetThen?.has(join) ?? true) && !claimedInside(join),
      ) ?? null
    )
    // With no `then`: the arms' code runs on into it straight after the container.
    function afterArms(): string[] {
      const found: string[] = []
      const seen = new Set<string>([containerId])
      const queue = [...armStarts]
      for (let head = 0; head < queue.length; head++) {
        const id = queue[head]!
        if (seen.has(id)) continue
        seen.add(id)
        if (fits(id)) found.push(id)
        queue.push(...(outgoing.get(id) ?? []).map((edge) => edge.target))
      }
      return found
    }
    // With a `then`: that node itself, or where the `then` path's own chain goes on to.
    function afterThen(thenId: string): string[] {
      if (fits(thenId)) return [thenId]
      const end = chainEnd(thenId)
      const endNode = byId.get(end)
      const after = outgoing.get(end) ?? []
      if (!endNode || isArmContainerType(endNode.type) || after.length !== 1) return []
      return fits(after[0]!.target) ? [after[0]!.target] : []
    }
    // An inner container that runs the node itself (its own merge, or its own meeting point) keeps it.
    function claimedInside(join: string): boolean {
      const passed = new Set<string>([containerId])
      const queue = [join]
      for (let head = 0; head < queue.length; head++) {
        for (const edge of incoming.get(queue[head]!) ?? []) {
          const id = edge.source
          if (passed.has(id)) continue
          passed.add(id)
          const inner = byId.get(id)
          if (inner && isArmContainerType(inner.type)) {
            if (MERGES_INTO_ARMS.has(inner.type) && index.joinOf(id) === join) return true
            if (afterOf(id) === join) return true
          }
          queue.push(id)
        }
      }
      return false
    }
  }

  const judged = new Map<string, boolean>()
  const index: ArmIndex = {
    byId,
    inDegree,
    arms,
    fieldArms,
    entries,
    mergesAt(containerId, join) {
      const key = JSON.stringify([containerId, join])
      const cached = judged.get(key)
      if (cached !== undefined) return cached
      const targets = arms.get(containerId)
      let result = targets !== undefined && targets.size >= 2 && targets.has(join)
      if (result) {
        for (const start of targets!) {
          if (start === join) continue
          const end = chainEnd(start)
          if (end === join || !(outgoing.get(end) ?? []).some((edge) => edge.target === join)) {
            result = false
            break
          }
        }
      }
      // Only the arms lead there: one way in per arm (a field-only arm is one).
      if (result) result = (entries.get(join) ?? 0) === targets!.size
      judged.set(key, result)
      return result
    },
    joinOf(containerId) {
      const targets = [...(arms.get(containerId) ?? [])]
      if (targets.length < 2) return null
      const successors = (id: string) => (outgoing.get(id) ?? []).map((edge) => edge.target)
      const reaches = (target: string, join: string): boolean => {
        if (target === join) return true
        const end = chainEnd(target)
        return end !== join && successors(end).includes(join)
      }
      const candidates = new Set([...targets, ...targets.flatMap((t) => successors(chainEnd(t)))])
      // Only the arms lead there, as codegen's `joinTarget` judges it.
      const container = byId.get(containerId)!
      const onlyArmsEnter = (join: string): boolean =>
        onlyArmsLeadInto(container, targets, join, graph) &&
        fieldArms.every((arm) => arm.target !== join || arm.source === containerId)
      const shared = [...candidates].filter(
        (id) =>
          (inDegree.get(id) ?? 0) >= 2 &&
          targets.every((target) => reaches(target, id)) &&
          onlyArmsEnter(id),
      )
      const chosen = shared.length === 1 ? shared : shared.filter((id) => targets.includes(id))
      return chosen.length === 1 ? chosen[0]! : null
    },
    afterOf,
  }
  return index
}

/**
 * The nodes only a container's ways lead to: those reached from `starts`
 * (not back through the container), less any another path also leads into,
 * and what that leaves cut off, until it holds. One pass over the graph.
 */
function waysRegion(
  containerId: string,
  starts: readonly string[],
  incoming: ReadonlyMap<string, readonly ArmEdge[]>,
  outgoing: ReadonlyMap<string, readonly ArmEdge[]>,
): Set<string> {
  const entry = new Set(starts)
  const region = new Set<string>()
  const queue = [...starts]
  while (queue.length > 0) {
    const id = queue.pop()!
    if (region.has(id) || id === containerId) continue
    region.add(id)
    for (const edge of outgoing.get(id) ?? []) queue.push(edge.target)
  }
  const enters = (edge: ArmEdge, target: string): boolean =>
    edge.source === containerId ? entry.has(target) : region.has(edge.source)
  const check = [...region]
  while (check.length > 0) {
    const id = check.pop()!
    if (!region.has(id)) continue
    if ((incoming.get(id) ?? []).every((edge) => enters(edge, id))) continue
    region.delete(id)
    for (const edge of outgoing.get(id) ?? []) if (region.has(edge.target)) check.push(edge.target)
  }
  return region
}

/** Where a container's ways start, for meeting after it: a try/catch's `finally` runs on a throw too. */
function afterStarts(
  container: ArmNode,
  out: readonly ArmEdge[],
  branchArms: ReadonlySet<string> | undefined,
): string[] {
  if (container.type === 'branch' || container.type === 'wait_for_event') {
    return [...(branchArms ?? [])]
  }
  if (container.type === 'try_catch') {
    return out
      .filter((edge) => edge.label === 'try' || edge.label === 'catch')
      .map((edge) => edge.target)
  }
  return out.filter((edge) => edge.label !== CONTINUE_LABEL).map((edge) => edge.target)
}

function armName(label: string | undefined): string {
  if (!label) return 'path'
  const shown = label.length > SHOWN_LABEL_LENGTH ? `${label.slice(0, SHOWN_LABEL_LENGTH)}…` : label
  return `“${shown}” path`
}
