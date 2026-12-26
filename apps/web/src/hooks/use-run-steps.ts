import { useState } from 'react'
import {
  failedOnly,
  flatSteps,
  focusStep,
  stepsMeta,
  type StepGroup,
  type StepItem,
  type StepListEntry,
} from '../lib/run-step-list'
import { stepRowDomId } from '../components/monitoring/parts/step-rows'

/** Past this many steps the list gets its filter. */
const LONG_LIST = 10

export type StepFilter = 'all' | 'failed'

/** A row of the list as it is drawn: a group's own rows follow it while it is open. */
export type StepListLine =
  | { kind: 'group'; group: StepGroup; open: boolean }
  | { kind: 'step'; item: StepItem; repeat: boolean; nested: boolean }

export interface RunSteps {
  count: number
  failedCount: number
  meta: string
  long: boolean
  lines: StepListLine[]
  filter: StepFilter
  setFilter: (filter: StepFilter) => void
  /** The step whose output shows; one at a time. */
  openStep: StepItem | undefined
  /** Where a live run is, or where an ended one stopped. */
  current: StepItem | undefined
  toggleStep: (item: StepItem) => void
  toggleGroup: (group: StepGroup) => void
  showCurrent: () => void
  /** Opens a step wherever the list has it folded or filtered away, and brings it into view. */
  show: (item: StepItem) => void
}

/** Which of a run's steps the list shows and which one is open, for the list and the canvas both. */
export function useRunSteps(entries: StepListEntry[], runStatus: string): RunSteps {
  const items = flatSteps(entries)
  const current = focusStep(items, runStatus)
  const long = items.length > LONG_LIST
  const failedCount = items.filter((i) => i.state === 'failed').length

  // A run that had succeeded when the page opened is read from its first step.
  const [fromStart] = useState(runStatus === 'complete')
  // Until someone opens or closes a row, the open one follows where the run is.
  const [picked, setPicked] = useState<string | null | undefined>(undefined)
  // Set by the filter, and held where it was once someone opens or closes a row.
  const [pickedFilter, setFilter] = useState<StepFilter | undefined>(undefined)
  const [groups, setGroups] = useState<Readonly<Record<string, boolean>>>({})

  const follows = fromStart ? items[0] : current
  const openStep = picked === undefined ? follows : items.find((i) => i.id === picked)
  const filter: StepFilter = !long
    ? 'all'
    : (pickedFilter ?? (runStatus === 'errored' && failedCount > 0 ? 'failed' : 'all'))

  const isOpen = (group: StepGroup) =>
    groups[group.id] ?? (picked === undefined && group.items.some((i) => i.id === openStep?.id))

  function linesOf(entry: StepListEntry): StepListLine[] {
    if (entry.kind === 'step') return [{ kind: 'step', item: entry, repeat: false, nested: false }]
    // Among the failed ones a group's row would only stand between them.
    const folded = filter === 'all'
    const open = !folded || isOpen(entry)
    const rows = open
      ? entry.items.map((item) => ({ kind: 'step' as const, item, repeat: true, nested: folded }))
      : []
    return folded ? [{ kind: 'group', group: entry, open }, ...rows] : rows
  }

  /** A run failing later must not filter away the row someone is reading. */
  function holdFilter() {
    setFilter((was) => was ?? filter)
  }

  function show(item: StepItem) {
    const group = entries.find(
      (e): e is StepGroup => e.kind === 'group' && e.items.some((i) => i.id === item.id),
    )
    if (group) setGroups((was) => ({ ...was, [group.id]: true }))
    if (filter === 'failed' && item.state !== 'failed') setFilter('all')
    else holdFilter()
    setPicked(item.id)
    // After the row is drawn open.
    requestAnimationFrame(() => {
      document
        .getElementById(stepRowDomId(item.id))
        ?.scrollIntoView({ block: 'center', behavior: 'smooth' })
    })
  }

  function toggleStep(item: StepItem) {
    // The rows around it stay as they are now that none follows the run.
    if (picked === undefined) {
      const held = entries.filter((e): e is StepGroup => e.kind === 'group' && isOpen(e))
      setGroups((was) => ({ ...Object.fromEntries(held.map((g) => [g.id, true])), ...was }))
    }
    holdFilter()
    setPicked(item.id === openStep?.id ? null : item.id)
  }

  function toggleGroup(group: StepGroup) {
    holdFilter()
    setGroups((was) => ({ ...was, [group.id]: !isOpen(group) }))
  }

  function showCurrent() {
    if (current) show(current)
  }

  return {
    count: items.length,
    failedCount,
    meta: stepsMeta(items, { runStatus, long: false, billable: true }),
    long,
    lines: (filter === 'failed' ? failedOnly(entries) : entries).flatMap(linesOf),
    filter,
    setFilter,
    openStep,
    current,
    toggleStep,
    toggleGroup,
    showCurrent,
    show,
  }
}
