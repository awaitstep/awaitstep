// What a delivery may be: the one rule for the tracker that builds it and the app that takes it.
import {
  ERROR_MESSAGE_CHARS,
  ERROR_NAME_CHARS,
  isSafeText,
  MAX_RUN_STEPS,
  MAX_STEPS,
  MAX_WAIT_MS,
  OUTPUT_CHARS,
  RUN_ID_CHARS,
  STEP_KEY,
  STEP_NAME_CHARS,
  TENANT_CHARS,
  WORKFLOW_CHARS,
  type DeliveredStep,
  type ErrorInfo,
  type RunDelivery,
} from './wire.js'

/** How far ahead of the receiver's clock a time in a delivery may be. */
const AHEAD_MS = 5 * 60_000
const RUN_STATUS = new Set(['queued', 'running', 'waiting', 'paused', 'complete', 'errored', 'terminated', 'lost']) // prettier-ignore
const STEP_STATUS = new Set(['running', 'retrying', 'waiting', 'complete', 'errored', 'unknown'])

const count = (v: unknown, max = Number.MAX_SAFE_INTEGER): v is number =>
  typeof v === 'number' && Number.isSafeInteger(v) && v >= 0 && v <= max && !Object.is(v, -0)
/** A text of a kept length that can be stored: no NUL, no half of a character pair. */
const short = (v: unknown, max: number): v is string =>
  typeof v === 'string' && v.length <= max && isSafeText(v)
const named = (v: unknown, max: number): v is string => short(v, max) && v.length > 0
const optional = (v: unknown, ok: (x: unknown) => boolean) => v === null || ok(v)
const errorOk = (v: unknown) =>
  !!v &&
  typeof v === 'object' &&
  short((v as ErrorInfo).name, ERROR_NAME_CHARS) &&
  short((v as ErrorInfo).message, ERROR_MESSAGE_CHARS)

const plain = (v: unknown): v is Record<string, unknown> =>
  !!v && typeof v === 'object' && !Array.isArray(v)

/** The fields of an error and no others, each read once. */
const errorOf = (v: unknown): ErrorInfo | null =>
  plain(v) ? ({ name: v.name, message: v.message } as ErrorInfo) : (v as null)

/** The fields of a step and no others, each read once. */
function stepOf(v: unknown): DeliveredStep | null {
  if (!plain(v)) return null
  const s = v as unknown as DeliveredStep
  return {
    key: s.key,
    name: s.name,
    kind: s.kind,
    index: s.index,
    status: s.status,
    attempt: s.attempt,
    output: s.output,
    error: errorOf(s.error),
    startedAt: s.startedAt,
    endedAt: s.endedAt,
    waitUntil: s.waitUntil,
    rev: s.rev,
  }
}

/**
 * A received body as a delivery, or null if it is not one. Signed is not the same as well-formed: whoever holds
 * a key can sign anything. What comes back is a new value holding the fields of a delivery and nothing else
 * that was in the body, each of a bounded size, with no step twice and no time ahead of the clock.
 *
 * It bounds each field, not the body: the receiver refuses a body larger than a delivery may be before it is
 * parsed. And it does not say whose run this is: the receiver takes the tenant and the workflow from the key
 * the body was signed with, never from the body, and does not let a body's `generation` alone replace a run.
 */
export function checkDelivery(value: unknown, now: number): RunDelivery | null {
  if (!plain(value)) return null
  const given = value as unknown as RunDelivery
  // `Array.from` reads a gap in a list as nothing there, which is then refused, where `map` would pass it over.
  const part = (v: unknown) => (Array.isArray(v) ? Array.from(v.slice(0, MAX_STEPS + 1)) : null)
  const steps = part(given.steps)?.map(stepOf)
  const missing = part(given.missingSteps)
  if (!steps || !missing) return null
  const d: RunDelivery = {
    workflow: given.workflow,
    runId: given.runId,
    tenant: given.tenant,
    generation: given.generation,
    instanceAt: given.instanceAt,
    statusAt: given.statusAt,
    rev: given.rev,
    runRev: given.runRev,
    status: given.status,
    endedBy: given.endedBy,
    startedAt: given.startedAt,
    endedAt: given.endedAt,
    output: given.output,
    error: errorOf(given.error),
    checkedAt: given.checkedAt,
    steps: steps as DeliveredStep[],
    stepCount: given.stepCount,
    more: given.more,
    missingSteps: missing,
  }
  if (d.tenant === undefined) delete d.tenant
  const time = (v: unknown) => count(v, now + AHEAD_MS)
  const ok =
    named(d.workflow, WORKFLOW_CHARS) &&
    named(d.runId, RUN_ID_CHARS) &&
    (d.tenant === undefined || named(d.tenant, TENANT_CHARS)) &&
    time(d.generation) &&
    d.generation > 0 &&
    time(d.instanceAt) &&
    time(d.statusAt) &&
    time(d.startedAt) &&
    time(d.checkedAt) &&
    optional(d.endedAt, time) &&
    count(d.rev) &&
    count(d.runRev) &&
    RUN_STATUS.has(d.status) &&
    (d.endedBy === null || d.endedBy === 'workflow' || d.endedBy === 'platform') &&
    optional(d.output, (v) => short(v, OUTPUT_CHARS)) &&
    optional(d.error, errorOk) &&
    count(d.stepCount, MAX_RUN_STEPS) &&
    typeof d.more === 'boolean' &&
    d.missingSteps.length <= MAX_STEPS &&
    d.missingSteps.every((k) => short(k, 600) && STEP_KEY.test(k)) &&
    d.steps.length <= MAX_STEPS &&
    d.steps.every(
      (s) =>
        !!s &&
        short(s.key, 600) &&
        STEP_KEY.test(s.key) &&
        short(s.name, STEP_NAME_CHARS) &&
        (s.kind === 'do' || s.kind === 'sleep' || s.kind === 'event') &&
        count(s.index, 999_999_999) &&
        s.key === `${s.kind}:${s.index}:${s.name}` &&
        STEP_STATUS.has(s.status) &&
        count(s.attempt, 1_000_000) &&
        optional(s.output, (v) => short(v, OUTPUT_CHARS)) &&
        optional(s.error, errorOk) &&
        optional(s.startedAt, time) &&
        optional(s.endedAt, time) &&
        // A wait ends ahead of the clock, and no further than a platform lets a run wait.
        optional(s.waitUntil, (v) => count(v, now + AHEAD_MS + MAX_WAIT_MS)) &&
        count(s.rev) &&
        s.rev <= d.rev,
    )
  if (!ok) return null
  // A step twice in one delivery: which of the two stands would be the receiver's guess.
  if (new Set(d.steps.map((s) => s.key)).size !== d.steps.length) return null
  return d
}
