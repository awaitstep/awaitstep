import { nanoid } from 'nanoid'
import { resolveStepNode, type StepManifest } from '@awaitstep/codegen'
import type { RunDeliveryRecord, RunDeliveryStep } from '@awaitstep/db'
import { MAX_RUN_STEPS, type DeliveredStep, type RunDelivery, type StepTry } from '@awaitstep/sdk'
import { STEP_OUTPUTS_PER_RUN_LIMIT } from './run-step-limits.js'
import type { ReportClaims } from './run-report-token.js'

const KIND = {
  do: 'do',
  sleep: 'sleep',
  event: 'waitForEvent',
  inline: 'inline',
  block: 'block',
} as const

/**
 * The characters of step errors and tries one run stores in all. A delivery is its tenant's own word, sent
 * as often as it likes: what a run keeps is bounded here, whatever it is sent.
 */
export const STEP_DETAILS_PER_RUN_LIMIT = 4 * 1024 * 1024

/**
 * The characters of step names one run stores in all. A name is a step's identity, so it is kept whole or the
 * step is not added: without this a run's rows, each short of the other limits, could still carry 512
 * characters of name apiece.
 */
export const STEP_NAMES_PER_RUN_LIMIT = 4 * 1024 * 1024

const iso = (ms: number | null): string | null => (ms === null ? null : new Date(ms).toISOString())

/** A cut output no longer parses: the tracker keeps an output as its JSON and cuts that at a length. */
function wasCut(output: string): boolean {
  try {
    JSON.parse(output)
    return false
  } catch {
    return true
  }
}

/** A step's tries as the run page reads them: when each ran and what it failed with. */
function triesOf(attempts: StepTry[]): string | null {
  if (attempts.length === 0) return null
  return JSON.stringify(
    attempts.map((a) => ({
      // Only the last tries are kept, so each says which it is.
      number: a.n,
      ...(a.startedAt !== null && { start: iso(a.startedAt) }),
      ...(a.endedAt !== null && { end: iso(a.endedAt) }),
      ...(a.error && { error: a.error }),
    })),
  )
}

/**
 * A delivered step in the columns steps are stored in. The run page knows four states of a step: one being
 * tried again is running, and one whose end never reached the tracker stays as it was last seen, open.
 */
function stepRow(step: DeliveredStep, manifest: StepManifest | undefined): RunDeliveryStep {
  const waits = step.kind === 'sleep' || step.kind === 'event'
  const status =
    step.status === 'retrying'
      ? 'running'
      : step.status === 'unknown'
        ? waits
          ? 'waiting'
          : 'running'
        : step.status
  return {
    id: nanoid(),
    nodeId: (manifest && resolveStepNode(manifest, step.name)) ?? null,
    stepName: step.name,
    kind: KIND[step.kind],
    // The tracker counts a name's uses from 0; a stored step's place among them starts at 1.
    stepIndex: step.index + 1,
    status,
    attemptCount: Math.max(1, step.attempt),
    error: step.error ? JSON.stringify(step.error) : null,
    startedAt: iso(step.startedAt),
    endedAt: iso(step.endedAt),
    waitUntil: iso(step.waitUntil),
    output: step.output,
    outputTruncated: step.output !== null && wasCut(step.output),
    attempts: triesOf(step.attempts),
    rev: step.rev,
  }
}

/**
 * Whose delivery it is: the claims its token was signed under or, from a runtime that is the app's own and
 * signs nothing, the same with no key (see `RunDeliveryRecord.key`).
 */
export type DeliverySource = Omit<ReportClaims, 'key'> & { key: string | null }

/**
 * A delivery as the database takes it. Whose run it is comes from the claims it was signed under, never
 * from what it says of itself.
 */
export function deliveryRecord(
  claims: DeliverySource,
  delivery: RunDelivery,
  manifest: StepManifest | undefined,
  now: number,
): RunDeliveryRecord {
  return {
    organizationId: claims.organizationId,
    workflowId: claims.workflowId,
    connectionId: claims.connectionId,
    key: claims.key,
    versionId: claims.versionId,
    versionNumber: claims.versionNumber,
    id: nanoid(),
    instanceId: delivery.runId,
    at: new Date(now).toISOString(),
    generation: delivery.generation,
    instanceAt: delivery.instanceAt,
    runRev: delivery.runRev,
    rev: delivery.rev,
    statusAt: delivery.statusAt,
    heardAt: delivery.checkedAt,
    status: delivery.status,
    endedBy: delivery.endedBy,
    // 0 until the tracker has seen the run's code start.
    startedAt: delivery.startedAt > 0 ? iso(delivery.startedAt) : null,
    endedAt: iso(delivery.endedAt),
    output: delivery.output,
    error: delivery.error ? JSON.stringify(delivery.error) : null,
    steps: delivery.steps.map((step) => stepRow(step, manifest)),
    outputsLimit: STEP_OUTPUTS_PER_RUN_LIMIT,
    detailsLimit: STEP_DETAILS_PER_RUN_LIMIT,
    stepsLimit: MAX_RUN_STEPS,
    namesLimit: STEP_NAMES_PER_RUN_LIMIT,
  }
}
