import type { DatabaseAdapter } from '@awaitstep/db'
import { isInstanceId } from '@awaitstep/codegen'
import { checkDelivery, type RunDelivery } from '@awaitstep/sdk'
import type { AppEmails } from '../types.js'
import type { RunInBackground } from '../types.js'
import { errorForLog } from './log-error.js'
import { createLogger } from './logger.js'
import { deliveryRecord, type DeliverySource } from './run-delivery-rows.js'
import { tellRunFailed, type FailureAlerting } from './run-failure.js'
import { createStepManifestCache } from './step-manifest-cache.js'

const log = createLogger('run-reports')

export const RUN_REPORTS_PATH = '/api/run-reports'

/** Where deployed workflows' trackers deliver their runs, and the key their tokens are signed with. */
export interface RunReports {
  /** The endpoint's full URL as a deployed Worker reaches it. */
  url: string
  secret: string
  /** Deliveries one workflow may make from one account in a minute; `REPORTS_PER_MINUTE` when unset. */
  perMinute?: number
  /** A deployed Worker, out on the internet, can't reach the address: its runs will not update. */
  unreachable?: boolean
  /** The address is public and not https: what is delivered to it can be read on the way. */
  unencrypted?: boolean
}

export const REPORTS_PER_MINUTE = 3_000

/**
 * A delivery's body may be this long. A tracker builds one to fit under 512 KiB; past this the body is
 * refused before it is read to its end or parsed.
 */
export const DELIVERY_BODY_BYTES = 600 * 1024

export interface TakeDeliveryDeps {
  db: DatabaseAdapter
  emails: AppEmails | undefined
  runInBackground: RunInBackground
  /** The organization's channels; absent, only the Inbox and email tell of a failure. */
  alerting?: FailureAlerting
}

/**
 * Taken, or why not: its key no longer holds (`gone`: and never will, its workflow or account was deleted),
 * it would add one run more than its workflow may, or (a delivery that adds no run) its run is not recorded
 * yet.
 */
export type DeliveryTaken =
  { taken: true } | { taken: false; why: 'key' | 'gone' | 'cap' | 'unrecorded' }

const manifestOf = createStepManifestCache()

/**
 * What arrived, as a delivery a run tracker sends for a run the platform could have: null for anything else.
 * The one check for every way a delivery reaches the app.
 */
export function trackerDelivery(given: unknown, now: number): RunDelivery | null {
  const delivery = checkDelivery(given, now)
  return delivery && isInstanceId(delivery.runId) ? delivery : null
}

/**
 * Records what a run's tracker delivered: the run and the steps that changed, each kept only where it is
 * newer than what is stored. A run this moved to `errored` is told to its workflow's watchers, once.
 */
export async function takeDelivery(
  { db, emails, runInBackground, alerting }: TakeDeliveryDeps,
  claims: DeliverySource,
  delivery: RunDelivery,
  now = Date.now(),
): Promise<DeliveryTaken> {
  // Which node each step is: read once for a deployed version, then remembered.
  const manifest = delivery.steps.length > 0 ? await manifestOf(db, claims, now) : undefined
  const outcome = await db.recordRunDelivery(deliveryRecord(claims, delivery, manifest, now))
  if (!outcome.taken) return outcome
  if (outcome.becameErrored) {
    runInBackground(
      tellFailed(db, claims, outcome.runId, delivery, emails, alerting).catch((err) =>
        log.warn('A failed run was not told', { runId: outcome.runId, ...errorForLog(err) }),
      ),
    )
  }
  return { taken: true }
}

/** A run delivery that reached the app from its own runtime, and whose run it says it is of. */
export interface OwnRunDelivery {
  organizationId: string
  workflowId: string
  connectionId: string
  /** The version the run's deploy went out with. */
  versionId: string
  versionNumber: number
  /** The delivery as it arrived: checked here before anything of it is written. */
  delivery: unknown
}

/** `malformed`: not a delivery a run tracker sends. */
export type OwnDeliveryTaken = DeliveryTaken | { taken: false; why: 'malformed' }

/**
 * Records deliveries no key vouches for: whoever hands them over answers for whose runs they are. Each is
 * checked as a signed one is, moves a recorded run on and adds none. Answers each in order: taken, why not,
 * or null for one that could not be written now. One run's are written in the order they are given. A failed run's watchers have been told when this returns:
 * nothing is left running behind it.
 */
export async function takeOwnDeliveries(
  { db, emails, alerting }: Pick<TakeDeliveryDeps, 'db' | 'emails' | 'alerting'>,
  deliveries: readonly OwnRunDelivery[],
  now = Date.now(),
): Promise<Array<OwnDeliveryTaken | null>> {
  const telling: Promise<unknown>[] = []
  const runInBackground = (work: Promise<unknown>) => void telling.push(work)
  const deps = { db, emails, alerting, runInBackground }
  // One run's deliveries are written one after the other, in the order given: two of them written at once
  // would each find the run as it was before either, and a run that failed would be told twice. Different
  // runs' are written side by side.
  const lanes = new Map<string, Promise<unknown>>()
  const taken = await Promise.all(
    deliveries.map(({ delivery: given, ...of }): Promise<OwnDeliveryTaken | null> => {
      const delivery = trackerDelivery(given, now)
      if (!delivery) return Promise.resolve({ taken: false, why: 'malformed' })
      const lane = JSON.stringify([of.workflowId, of.connectionId, delivery.runId])
      const turn = (lanes.get(lane) ?? Promise.resolve()).then(() =>
        takeDelivery(deps, { ...of, key: null }, delivery, now).catch(() => null),
      )
      lanes.set(lane, turn)
      return turn
    }),
  )
  await Promise.allSettled(telling)
  return taken
}

/** Tells a failed run's watchers, with the step it stopped at. */
async function tellFailed(
  db: DatabaseAdapter,
  claims: DeliverySource,
  runId: string,
  delivery: RunDelivery,
  emails: AppEmails | undefined,
  alerting: FailureAlerting | undefined,
): Promise<void> {
  const failure = await db.getRunFailure(runId, claims.workflowId, claims.organizationId)
  if (!failure) return
  const failedHere = delivery.steps.filter((step) => step.status === 'errored').at(-1)
  await tellRunFailed(
    db,
    {
      place: failure.place,
      workflowId: claims.workflowId,
      workflowName: failure.workflowName,
      runId,
      errorMessage: [delivery.error?.message, failedHere?.error?.message].find(
        (message) => typeof message === 'string' && message !== '',
      ),
    },
    failure.step,
    emails,
    alerting,
  )
}
