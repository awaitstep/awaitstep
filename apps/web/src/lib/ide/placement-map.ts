import type { StepPlacement } from '@awaitstep/codegen'
import { CONTINUE_LABEL, type WorkflowNode } from '@awaitstep/ir'
import { choiceKey, placementKey, type FlowEdge } from './step-flow-choices'
import type { StepRow } from './step-order'
import type { PlacementChoice } from './step-placements'

/** One line of the "Where should it go?" map, top to bottom. */
export type PlacementMapLine =
  | { type: 'step'; row: StepRow; depth: number }
  /** What a branch is called, over its first line. */
  | { type: 'arm'; key: string; label: string; depth: number }
  /** A place the new step can go: it lands exactly here. */
  | { type: 'slot'; choice: PlacementChoice; depth: number }
  /** A step this path runs next too; its own line, with its places, is under another branch. */
  | { type: 'shared'; key: string; nodeId: string; depth: number }

/**
 * The workflow as a list of lines with every place between them, so that a
 * place reads by where it is. Each choice is on it once: one that fits no gap
 * is listed under the step it follows, under its own name.
 */
export function placementMap(
  rows: readonly StepRow[],
  edges: readonly FlowEdge[],
  choices: readonly PlacementChoice[],
): PlacementMapLine[] {
  const childrenOf = new Map<string | null, StepRow[]>()
  const known = new Set<string>()
  for (const row of rows) {
    const parent = row.parentId !== null && known.has(row.parentId) ? row.parentId : null
    known.add(row.nodeId)
    const siblings = childrenOf.get(parent)
    if (siblings) siblings.push(row)
    else childrenOf.set(parent, [row])
  }

  const edgeById = new Map(edges.map((edge) => [edge.id, edge]))
  const left = new Map(choices.map((choice) => [choiceKey(choice), choice]))
  const lines: PlacementMapLine[] = []

  function take(matches: (choice: PlacementChoice) => boolean): PlacementChoice | undefined {
    for (const [key, choice] of left) {
      if (!matches(choice)) continue
      left.delete(key)
      return choice
    }
    return undefined
  }

  function slot(choice: PlacementChoice | undefined, depth: number) {
    if (choice) lines.push({ type: 'slot', choice, depth })
  }

  /** The connection from `source` into `target`; for an arm's first step, the arm's own one. */
  function onEdge(source: string, target: string, arm?: string | null) {
    return take(({ placement }) => {
      if (!('after' in placement) || 'arm' in placement || placement.edgeId === undefined) {
        return false
      }
      const edge = edgeById.get(placement.edgeId)
      if (edge?.source !== source || edge.target !== target) return false
      return arm === undefined || (edge.label ?? null) === arm
    })
  }

  function afterNode(nodeId: string) {
    return take(
      ({ placement }) =>
        'after' in placement &&
        placement.after === nodeId &&
        ('arm' in placement ? placement.arm === CONTINUE_LABEL : placement.edgeId === undefined),
    )
  }

  function walk(parentId: string | null, depth: number) {
    const siblings = childrenOf.get(parentId) ?? []
    siblings.forEach((row, at) => {
      if (parentId !== null) {
        if (row.armStart) {
          lines.push({ type: 'arm', key: `${row.nodeId}-arm`, label: row.arm ?? 'Branch', depth })
        }
        slot(onEdge(parentId, row.nodeId, row.armStart ? row.arm : undefined), depth)
      }
      lines.push({ type: 'step', row, depth })
      const next = siblings[at + 1]
      // Only its way on: a branch that skips straight to `next` is a place of its own.
      const direct =
        next && !next.armStart ? onEdge(row.nodeId, next.nodeId, CONTINUE_LABEL) : undefined
      walk(row.nodeId, depth + 1)
      openPlaces(row.nodeId, depth + 1)
      slot(afterNode(row.nodeId) ?? direct, depth)
      for (const nodeId of row.thenRuns ?? []) {
        lines.push({ type: 'shared', key: `${row.nodeId}-${nodeId}`, nodeId, depth })
      }
    })
  }

  /** Empty branches, and any connection no gap above stands for. */
  function openPlaces(nodeId: string, depth: number) {
    for (;;) {
      const choice = take(
        ({ placement }) =>
          'after' in placement &&
          placement.after === nodeId &&
          ('arm' in placement ? placement.arm !== CONTINUE_LABEL : placement.edgeId !== undefined),
      )
      if (!choice) return
      lines.push({ type: 'arm', key: `${choiceKey(choice)}-arm`, label: armName(choice), depth })
      slot(choice, depth)
    }
  }

  function armName({ placement, label }: PlacementChoice): string {
    if ('arm' in placement) return placement.arm ?? 'New branch'
    const edge =
      'edgeId' in placement && placement.edgeId ? edgeById.get(placement.edgeId) : undefined
    return edge?.label ?? label
  }

  slot(
    take(({ placement }) => 'first' in placement),
    0,
  )
  walk(null, 0)
  for (const choice of left.values()) slot(choice, 0)
  return lines
}

/**
 * The key of the map's own choice for a place. "Before B" names the line from
 * A to B; where that is A's one way on, the map lists it as "after A".
 */
export function mapKey(placement: StepPlacement, choices: readonly PlacementChoice[]): string {
  const key = placementKey(placement)
  if (!('after' in placement) || choices.some((choice) => choiceKey(choice) === key)) return key
  const plain = placementKey({ after: placement.after })
  return choices.some((choice) => choiceKey(choice) === plain) ? plain : key
}

/** The lines drawn down the map at one row, so that the flow reads as one path. */
export interface MapRails {
  /** For each block the row is inside, outermost first: its line goes on below. */
  through: boolean[]
  /** The row's own path comes from the row above, and goes on to the one below. */
  above: boolean
  below: boolean
}

export function mapRails(lines: readonly PlacementMapLine[]): MapRails[] {
  // A branch starts a path of its own, and a step nothing leads to joins none.
  const starts = lines.map(
    (line, at) =>
      line.type === 'arm' ||
      (line.type === 'step' &&
        !line.row.continuesAbove &&
        !line.row.armStart &&
        lines.slice(0, at).some((earlier) => earlier.type === 'step')),
  )

  /** Whether the path at `depth` has more after `at`, past anything nested in it. */
  function goesOn(at: number, depth: number): boolean {
    for (let next = at + 1; next < lines.length; next++) {
      const line = lines[next]!
      if (line.depth > depth) continue
      return line.depth === depth && !starts[next]
    }
    return false
  }

  /** Whether the block at `depth` has another branch after `at`. */
  function hasMoreBranches(at: number, depth: number): boolean {
    for (let next = at + 1; next < lines.length; next++) {
      const line = lines[next]!
      if (line.depth <= depth) return false
      if (line.depth === depth + 1 && line.type === 'arm') return true
    }
    return false
  }

  function comesFrom(at: number, depth: number): boolean {
    for (let before = at - 1; before >= 0; before--) {
      const line = lines[before]!
      if (line.depth > depth) continue
      return line.depth === depth && line.type !== 'arm'
    }
    // The first row follows Start.
    return depth === 0
  }

  return lines.map((line, at) => ({
    through: Array.from(
      { length: line.depth },
      (_, depth) => goesOn(at, depth) || hasMoreBranches(at, depth),
    ),
    above: !starts[at] && comesFrom(at, line.depth),
    below:
      line.type !== 'arm' && ((lines[at + 1]?.depth ?? 0) > line.depth || goesOn(at, line.depth)),
  }))
}

/** A place in words that stand alone, away from the map: "In onTimeout, before Say Hello". */
export function placeLabel(
  choice: PlacementChoice,
  edges: readonly FlowEdge[],
  nodes: ReadonlyMap<string, Pick<WorkflowNode, 'name'>>,
): string {
  const { placement } = choice
  if ('first' in placement) return choice.label
  if ('arm' in placement) {
    return placement.arm === null || placement.arm === CONTINUE_LABEL
      ? choice.label
      : `In ${placement.arm} of ${choice.nodeName}`
  }
  const edge =
    placement.edgeId === undefined ? undefined : edges.find((e) => e.id === placement.edgeId)
  if (!edge) return choice.label
  const before = `before ${nodes.get(edge.target)?.name ?? 'the next step'}`
  return edge.label && edge.label !== CONTINUE_LABEL
    ? `In ${edge.label}, ${before}`
    : `After ${choice.nodeName}, ${before}`
}
