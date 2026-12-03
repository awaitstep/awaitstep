import { ProviderUnreadableError } from '@awaitstep/codegen'
import type { DatabaseAdapter } from '@awaitstep/db'
import type { AppEmails } from '../types.js'
import { endNoted } from './run-detail-save.js'
import { syncRunById } from './run-sync.js'

/** A run that said it is over: its steps and output are still to be read from its provider. */
export interface EndedRun {
  runId: string
  workflowId: string
  organizationId: string
  connectionId: string
}

/**
 * Reads an ended run and saves what its provider has. True when the run is
 * done with, false when it should be tried again, and `restMs` when its
 * account can't be read for that long: none of its runs is read meanwhile.
 */
export type ReadEndedRun = () => Promise<boolean | { restMs: number }>

/**
 * Where ended runs wait to be read, at a pace their accounts can take, and
 * again when a read fails. A run it loses or refuses keeps its reported end,
 * unconfirmed.
 */
export interface EndedRunQueue {
  /**
   * Takes the run and has `read` read it. Settles once the queue is done
   * with the run; rejects when it will not take it.
   */
  add(run: EndedRun, read: ReadEndedRun): Promise<void>
}

/**
 * The queue's work on one run: reads it from its provider and saves its
 * status, output, error and steps, as any read of a run does. False while
 * the provider has not noted the end, does not know the run yet, or the end
 * is still to be confirmed (read without its steps, here or by another read). An
 * account that can't be read for now is left to rest.
 */
export async function readEndedRun(
  db: DatabaseAdapter,
  run: EndedRun,
  emails?: AppEmails,
): Promise<boolean | { restMs: number }> {
  let notYet = false
  let pending = true
  try {
    const detail = await syncRunById(db, run.runId, run.workflowId, run.organizationId, {
      emails,
      onNotYet: () => {
        notYet = true
      },
      onSaved: (endPending) => {
        pending = endPending
      },
    })
    return detail ? endNoted(detail) && !pending : !notYet
  } catch (err) {
    if (err instanceof ProviderUnreadableError) return { restMs: err.retryAfterSeconds * 1_000 }
    throw err
  }
}
