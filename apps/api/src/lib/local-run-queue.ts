import type { EndedRunQueue } from './ended-runs.js'
import { errorForLog } from './log-error.js'
import { createLogger } from './logger.js'

const log = createLogger('run-queue')

/** How long an ended run waits before each read: its provider may take a moment to have the end. */
export const END_READ_WAITS: readonly number[] = [1_000, 3_000, 10_000]
/** The reads one account's runs get in a minute; the rest wait their turn. */
const READS_PER_MINUTE = 100
/** Past this many of one account's waiting (a minute of its reads), a run is refused. */
const WAITING_LIMIT = 100
/** One workflow's share of that: its runs can't take every place of its account's other workflows. */
const WORKFLOW_SHARE = 0.5
/** A run held this long was let go of unfinished: a runtime cut its work off. */
const FORGET_AFTER_MS = 5 * 60_000

const wait = (ms: number) =>
  ms <= 0 ? Promise.resolve() : new Promise<void>((resolve) => setTimeout(resolve, ms))

export interface LocalRunQueueOptions {
  waits?: readonly number[]
  perMinute?: number
  /** How many of one account's runs wait at once. */
  limit?: number
}

interface Account {
  /** When its next read may begin. */
  next: number
  /** Until when it can't be read: none of its runs is, and none is taken. */
  restsUntil: number
  /** Its waiting runs, each with its workflow and when it is taken to be gone. */
  waiting: Map<string, { workflowId: string; until: number }>
}

/**
 * The queue of one process: ended runs wait in memory, each account's read
 * one after another at its pace, and a read that fails or comes too early is
 * tried again after the next wait. A run waiting already is not taken twice,
 * and an account past its limit of waiting runs, or a workflow past its share
 * of them, has the next refused. An
 * account that can't be read has its waiting runs let go of, unread. Nothing
 * here outlives the process: a run it drops keeps its reported end, unconfirmed,
 * until its provider is next read.
 */
export function createLocalRunQueue(options: LocalRunQueueOptions = {}): EndedRunQueue {
  const waits = options.waits ?? END_READ_WAITS
  const spacing = 60_000 / (options.perMinute ?? READS_PER_MINUTE)
  const limit = options.limit ?? WAITING_LIMIT
  const accounts = new Map<string, Account>()

  const accountOf = (connectionId: string, now: number): Account => {
    const known = accounts.get(connectionId)
    if (known) return known
    // An account is forgotten only once nothing of it waits, and its pace and its rest have run out.
    for (const [id, other] of accounts) {
      if (other.waiting.size === 0 && other.next <= now && other.restsUntil <= now) {
        accounts.delete(id)
      }
    }
    const account: Account = { next: 0, restsUntil: 0, waiting: new Map() }
    accounts.set(connectionId, account)
    return account
  }

  const turn = async (account: Account) => {
    const now = Date.now()
    const at = Math.max(now, account.next)
    account.next = at + spacing
    await wait(at - now)
  }

  return {
    async add(run, read) {
      const now = Date.now()
      const account = accountOf(run.connectionId, now)
      if (account.restsUntil > now) throw new Error('The account’s runs are not being read for now')
      let ofWorkflow = 0
      for (const [runId, held] of account.waiting) {
        if (held.until <= now) account.waiting.delete(runId)
        else if (held.workflowId === run.workflowId) ofWorkflow += 1
      }
      // One read serves both.
      if (account.waiting.has(run.runId)) return
      if (account.waiting.size >= limit) {
        throw new Error('Too many of the account’s ended runs are waiting to be read')
      }
      if (ofWorkflow >= limit * WORKFLOW_SHARE) {
        throw new Error('Too many of the workflow’s ended runs are waiting to be read')
      }
      const mine = { workflowId: run.workflowId, until: now + FORGET_AFTER_MS }
      account.waiting.set(run.runId, mine)
      try {
        for (const pause of waits) {
          await wait(pause)
          await turn(account)
          if (account.restsUntil > Date.now()) return
          const done = await read().catch((err) => {
            log.warn('Reading an ended run failed', { runId: run.runId, ...errorForLog(err) })
            return false
          })
          if (typeof done === 'object') {
            account.restsUntil = Math.max(account.restsUntil, Date.now() + done.restMs)
            return
          }
          if (done) return
        }
      } finally {
        if (account.waiting.get(run.runId) === mine) account.waiting.delete(run.runId)
      }
    },
  }
}
