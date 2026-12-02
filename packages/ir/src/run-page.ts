import type { ItemNodes } from './item-page.js'

// A run's own page (26a–26c): what it opens on, and what moves while it is
// open. The dashboard's alone; the public run reads keep their own shapes.

/** What of a run moves while its page is open: one message of its stream, or one poll. */
export interface RunPageRecord {
  status: string
  output: string | null
  error: string | null
  updatedAt: string
}

export type RunPageStepKind = 'do' | 'sleep' | 'waitForEvent' | 'rollback'
export type RunPageStepStatus = 'running' | 'waiting' | 'complete' | 'errored'

/** A step as the page lists it; its output and tries are read when it is selected. */
export interface RunPageStep {
  id: string
  /** The canvas node it belongs to, when the deploy's manifest could say. */
  nodeId: string | null
  stepName: string
  kind: RunPageStepKind
  /** 1-based occurrence per (label, kind): a loop repeats a label. */
  stepIndex: number
  status: RunPageStepStatus
  attemptCount: number
  error: string | null
  startedAt: string | null
  endedAt: string | null
}

export interface RunPageSteps {
  data: RunPageStep[]
  /** Member node id → leader node id, for nodes whose code ran inside a merged step. */
  coalescedInto: Record<string, string>
  /** Why there are no steps to show, where the provider says. */
  notice?: string
  /** The steps could not be read this time; the ones already shown still stand. */
  unavailable?: true
  /** The run has ended and these are from a moment before: a later read has the last of them. */
  behind?: true
}

export type RunPageTrigger = 'dashboard' | 'api' | 'schedule' | 'workflow' | 'direct'

/** The run as the page's head and band show it. */
export interface RunPageRun extends RunPageRecord {
  id: string
  instanceId: string
  createdAt: string
  /** The version's number, kept when the version itself is deleted. */
  versionNumber: number | null
  /** How it was started; null on runs from before it was kept. */
  trigger: RunPageTrigger | null
  /** Whether its start payload was kept: read when it is opened. */
  hasParams: boolean
  /** The account Run again sends it to; null when it has none. */
  connectionId: string | null
  /** A call's measured time; null for a workflow's run. */
  durationMs: number | null
  /** A function's call, or a request a workflow's own handler answered: it has no steps. */
  isCall: boolean
  /** A call's HTTP status, null when no answer came; a run has none. */
  responseStatus?: number | null
  /** The account it went out on, while the organization still has it; `suffix` while the project still uses it. */
  account: { name: string; suffix: string | null } | null
}

/** The graph a run took, as text for the canvas, and what its nodes are. */
export interface RunPageGraph {
  /** Null once the run's version is deleted. */
  ir: string | null
  nodes: ItemNodes
}

/** Everything a run's page opens on, in one answer. A call has neither steps nor a graph. */
export interface RunPage {
  run: RunPageRun
  steps?: RunPageSteps
  graph?: RunPageGraph
}

/** What is read again while the page is open and its stream is not. */
export interface RunPageState {
  record: RunPageRecord
  steps: RunPageSteps
}

/**
 * Whether a run is a call: AwaitStep's own `call_` id stands where a
 * provider's instance id would. A run started outside keeps the id it was
 * given there, whatever it looks like.
 */
export function isCallRun(run: { instanceId: string; trigger?: string | null }): boolean {
  return run.instanceId.startsWith('call_') && run.trigger !== 'direct'
}
