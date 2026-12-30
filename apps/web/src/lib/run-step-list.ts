import type { RunStep } from './api-client'
import {
  isInterruptedStep,
  isPausedStep,
  isTerminalRunStatus,
  isTimedOutWait,
  type Containment,
  type TimelineRow,
} from './run-steps'

/** How a step row reads on the run page (26a–26c). */
export type StepRowState =
  'done' | 'failed' | 'waiting' | 'running' | 'paused' | 'timedOut' | 'interrupted'

export interface StepItem {
  kind: 'step'
  id: string
  /** The node's name when the step maps to one, else its label. */
  name: string
  /** The provider's label, e.g. `hbd0uwviy1_w-1`. */
  label: string
  state: StepRowState
  row: TimelineRow
  step: RunStep
}

/** One node's repeated steps — a loop's iterations — folded into one row. */
export interface StepGroup {
  kind: 'group'
  id: string
  nodeId: string
  name: string
  /** "loop · 24 iterations", or "Ran 3 times" outside a loop. */
  meta: string
  /** Its rows are a loop's iterations. */
  inLoop: boolean
  state: StepRowState
  startOffsetMs: number
  durationMs: number
  items: StepItem[]
}

export type StepListEntry = StepItem | StepGroup

export function stepRowState(step: RunStep, runStatus: string): StepRowState {
  if (isTimedOutWait(step)) return 'timedOut'
  if (isInterruptedStep(step, runStatus)) return 'interrupted'
  if (isPausedStep(step, runStatus)) return 'paused'
  switch (step.status) {
    case 'complete':
      return 'done'
    case 'errored':
      return 'failed'
    case 'waiting':
      return 'waiting'
    default:
      return 'running'
  }
}

const GROUP_RANK: Record<StepRowState, number> = {
  failed: 6,
  running: 5,
  waiting: 4,
  paused: 3,
  interrupted: 2,
  timedOut: 1,
  done: 0,
}

interface StepListInput {
  rows: TimelineRow[]
  steps: RunStep[]
  runStatus: string
  /** Node id → its name. */
  nodeNames: Record<string, string>
  /** Which container each node sits in, to call a loop's repeats iterations. */
  containment: Containment
  /** Node id → its type. */
  types: ReadonlyMap<string, string>
}

/**
 * The run's steps in start order, a node's repeated steps (a loop's
 * iterations) folded into one group at the first one's place.
 */
export function buildStepList({
  rows,
  steps,
  runStatus,
  nodeNames,
  containment,
  types,
}: StepListInput): StepListEntry[] {
  const byId = new Map(steps.map((s) => [s.id, s]))
  const items: StepItem[] = rows.flatMap((row) => {
    const step = byId.get(row.id)
    if (!step) return []
    return [
      {
        kind: 'step' as const,
        id: row.id,
        name: (row.nodeId && nodeNames[row.nodeId]) || row.label,
        label: row.label,
        state: stepRowState(step, runStatus),
        row,
        step,
      },
    ]
  })

  const perNode = new Map<string, StepItem[]>()
  for (const item of items) {
    if (!item.row.nodeId) continue
    const list = perNode.get(item.row.nodeId) ?? []
    list.push(item)
    perNode.set(item.row.nodeId, list)
  }

  const placed = new Set<string>()
  const entries: StepListEntry[] = []
  for (const item of items) {
    const nodeId = item.row.nodeId
    const repeats = nodeId ? perNode.get(nodeId)! : [item]
    if (repeats.length < 2) {
      entries.push(item)
      continue
    }
    if (placed.has(nodeId!)) continue
    placed.add(nodeId!)
    entries.push(groupOf(nodeId!, repeats, nodeNames, containment, types))
  }
  return entries
}

function groupOf(
  nodeId: string,
  items: StepItem[],
  nodeNames: Record<string, string>,
  containment: Containment,
  types: ReadonlyMap<string, string>,
): StepGroup {
  const start = Math.min(...items.map((i) => i.row.startOffsetMs))
  const end = Math.max(...items.map((i) => i.row.startOffsetMs + i.row.durationMs))
  const state = items.reduce<StepRowState>(
    (worst, i) => (GROUP_RANK[i.state] > GROUP_RANK[worst] ? i.state : worst),
    'done',
  )
  const inLoop = types.get(nodeId) === 'loop' || containment.get(nodeId)?.type === 'loop'
  return {
    kind: 'group',
    id: `group:${nodeId}`,
    nodeId,
    name: nodeNames[nodeId] || items[0]!.label,
    inLoop,
    meta: inLoop ? `loop · ${items.length} iterations` : `Ran ${items.length} times`,
    state,
    startOffsetMs: start,
    durationMs: end - start,
    items,
  }
}

/** Every step, groups opened. */
export function flatSteps(entries: StepListEntry[]): StepItem[] {
  return entries.flatMap((e) => (e.kind === 'group' ? e.items : [e]))
}

function plural(n: number, word: string): string {
  return `${n} ${word}${n === 1 ? '' : 's'}`
}

/**
 * The step count beside the card's title. Cloudflare bills each step it runs,
 * sleeps and waits included, but not rollbacks or retries (a step tried three
 * times is one record), and not inline nodes or blocks (a loop or parallel
 * around steps of its own), which are no steps of its own: `billable` counts
 * the same way. A test run's steps
 * aren't the person's usage, so its pane says only how many there are. A long
 * list adds how many failed.
 */
export function stepsMeta(
  items: StepItem[],
  { runStatus, long, billable }: { runStatus: string; long: boolean; billable: boolean },
): string {
  const soFar = isTerminalRunStatus(runStatus) ? '' : ' so far'
  const ofKind = (kind: StepItem['step']['kind']) =>
    billable ? items.filter((i) => i.step.kind === kind).length : 0
  const rollbacks = ofKind('rollback')
  const inline = ofKind('inline')
  const blocks = ofKind('block')
  const parts = [
    billable
      ? `${plural(items.length - rollbacks - inline - blocks, 'billable step')}${soFar}`
      : `${plural(items.length, 'step')}${soFar}`,
  ]
  if (inline > 0) parts.push(`${inline} inline`)
  if (rollbacks > 0) parts.push(plural(rollbacks, 'rollback'))
  if (long) parts.push(`${items.filter((i) => i.state === 'failed').length} failed`)
  return parts.join(' · ')
}

/** Only failed steps; a group keeps just its failed iterations. */
export function failedOnly(entries: StepListEntry[]): StepListEntry[] {
  return entries.flatMap((entry): StepListEntry[] => {
    if (entry.kind === 'step') return entry.state === 'failed' ? [entry] : []
    const items = entry.items.filter((i) => i.state === 'failed')
    return items.length > 0 ? [{ ...entry, items }] : []
  })
}

/**
 * The step a page opens on: where a failed run stopped, where a live run is,
 * else its last step.
 */
export function focusStep(items: StepItem[], runStatus: string): StepItem | undefined {
  const last = (keep: (i: StepItem) => boolean) => items.filter(keep).at(-1)
  if (runStatus === 'errored') return last((i) => i.state === 'failed') ?? items.at(-1)
  if (!isTerminalRunStatus(runStatus)) {
    return (
      last((i) => i.state === 'running' || i.state === 'waiting' || i.state === 'paused') ??
      items.at(-1)
    )
  }
  return items.at(-1)
}

const ITERATION = / \[(\d+)\](?:-\d+)?$/

/** "Iteration 1" for a loop's first: a step's label counts them from zero. Null for a label with none. */
export function iterationName(label: string): string | null {
  const round = ITERATION.exec(label)
  return round ? `Iteration ${Number(round[1]) + 1}` : null
}

/** Whether the run still waits for its start. One with steps is queued again, after a wait or a pause. */
export function hasNotStarted(items: StepItem[], runStatus: string): boolean {
  return runStatus === 'queued' && items.length === 0
}

/** The line under the run's duration: where it is or where it stopped. */
export function runWhereabouts(items: StepItem[], runStatus: string): string {
  switch (runStatus) {
    case 'errored': {
      const at = items.filter((i) => i.state === 'failed').at(-1)
      return at ? `Stopped at ${at.name}` : 'Failed'
    }
    case 'complete':
      return 'Finished'
    case 'terminated':
      return 'Terminated'
    case 'paused':
      return 'Paused'
    case 'lost':
      return 'Stopped reporting'
    case 'queued':
      return hasNotStarted(items, runStatus) ? 'Not started yet' : 'Queued'
  }
  const now = items.filter((i) => i.state === 'running' || i.state === 'waiting').at(-1)
  if (!now) return 'Starting'
  if (now.step.kind === 'waitForEvent') return 'Waiting for an event'
  if (now.step.kind === 'sleep') return `Sleeping at ${now.name}`
  return `At ${now.name}`
}
