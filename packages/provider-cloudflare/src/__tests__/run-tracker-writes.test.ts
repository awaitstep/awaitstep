import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  journaledHost,
  journaledRun,
  RunJournal,
  trackerName,
  type RunDelivery,
  type WorkflowHost,
} from '@awaitstep/sdk'
import { countedSql } from './fixtures/sqlite.js'

// The tracker's own class and the journal as a deployed Worker runs them, over a real SQLite database, with
// the alarm fired when it is due: what one run costs in calls to its tracker and in rows written, which is
// what Cloudflare bills a tracker by.

vi.mock('cloudflare:workers', () => ({
  DurableObject: class {
    constructor(
      readonly ctx: unknown,
      readonly env: unknown,
    ) {}
  },
}))
// The path the emitted bundle reaches the tracker's rules by.
vi.mock('#awaitstep/run-tracker/index', () => import('@awaitstep/sdk'))

const { runTracker, trackerSink } = await import('../runtime/tracker/run-tracker-object.js')

const TOKEN = 'eyJ3IjoidzEifQ.c2VjcmV0LW9mLXRoZS1kZXBsb3k'
const RUN = { workflow: 'workflow', runId: 'r1' }

const host: WorkflowHost = {
  do: async (_name, _config, fn) => fn({ attempt: 1 }),
  sleep: async () => {},
  sleepUntil: async () => {},
  waitForEvent: async () => undefined as never,
  startWorkflow: async () => ({ id: 'i' }) as never,
  workflowStatus: async () => ({ status: 'running' }) as never,
  getInstance: async () => null,
  callScript: async () => undefined,
}

/** One run of `steps` durable steps, each taking `stepMs`, from its creation to the app having all of it. */
async function runOf(steps: number, stepMs: number) {
  // Only the clock and the timers: what the tracker really waits for (signing a delivery) is given its turn.
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] })
  const sql = countedSql()
  // The pace of deliveries has a spread: the same one every time here.
  vi.spyOn(Math, 'random').mockReturnValue(0.5)
  // Signing a delivery takes real time, which the fake clock does not move: how many steps a delivery
  // gathers would then turn on the machine's speed. Signed at once here, every run batches the same way.
  vi.spyOn(crypto.subtle, 'importKey').mockResolvedValue({} as CryptoKey)
  vi.spyOn(crypto.subtle, 'sign').mockResolvedValue(new ArrayBuffer(32))
  const counts = { calls: 0, alarmsSet: 0 }
  const deliveries: RunDelivery[] = []
  vi.stubGlobal('fetch', async (_url: string, init: { body: string }) => {
    const delivery = JSON.parse(init.body) as RunDelivery
    deliveries.push(delivery)
    return new Response(JSON.stringify({ rev: delivery.rev }), { status: 202 })
  })
  const named = (name: string) => ({
    name,
    equals: (other: { name: string }) => other.name === name,
  })
  let alarm: ReturnType<typeof setTimeout> | undefined
  const ns = { idFromName: named, get: () => stub }
  const ctx = {
    id: named(trackerName(RUN)),
    storage: {
      sql,
      setAlarm: async (at: number) => {
        counts.alarmsSet++
        clearTimeout(alarm)
        alarm = setTimeout(() => void tracker.alarm(), Math.max(0, at - Date.now()))
      },
      deleteAlarm: async () => clearTimeout(alarm),
      deleteAll: async () => {},
    },
  }
  const env = {
    AWAITSTEP_RUN_TRACKER: ns,
    AWAITSTEP_REPORT_URL: 'https://app.test/api/run-reports',
    AWAITSTEP_REPORT_TOKEN: TOKEN,
  }
  const Tracker = runTracker() as unknown as new (
    ctx: unknown,
    env: unknown,
  ) => {
    events: (run: unknown, events: unknown[]) => Promise<void>
    alarm: () => Promise<void>
  }
  const tracker = new Tracker(ctx, env)
  const stub = {
    events: (run: unknown, events: unknown[]) => {
      counts.calls++
      return tracker.events(run, events)
    },
  }

  // As the Worker's own start path tells it.
  const createdAt = Date.now()
  await stub.events({ ...RUN, createdAt: 0 }, [{ t: 'created', at: createdAt, expectBy: createdAt + 30_000 }]) // prettier-ignore
  const journal = new RunJournal(trackerSink(ns as never), { ...RUN, createdAt }, () => {})
  const flow = journaledHost(host, journal)
  const done = journaledRun(journal, async () => {
    for (let i = 0; i < steps; i++) {
      await flow.do(`step ${i}`, {}, async () => {
        if (stepMs) await new Promise((resolve) => setTimeout(resolve, stepMs))
        return i
      })
    }
    return 'ok'
  })
  for (let ms = 0; ms < steps * stepMs + 30_000; ms += 25) {
    await vi.advanceTimersByTimeAsync(25)
    await new Promise((resolve) => setImmediate(resolve))
  }
  await done
  clearTimeout(alarm)

  const reported = new Map<string, string>()
  for (const d of deliveries) for (const s of d.steps) reported.set(s.name, s.status)
  return {
    calls: counts.calls,
    // An alarm set is a row written too.
    rows: sql.written + counts.alarmsSet,
    deliveries: deliveries.length,
    status: deliveries.at(-1)?.status,
    steps: [...reported.values()],
    stepsTable: sql.tables > 1,
  }
}

describe('what a run costs its tracker', () => {
  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
  })

  // Measured on a real account before the run's row held its steps: 24.8 calls and 51.7 rows for such a run.
  it('ten quick steps: one call for each step, and one row written for each call', async () => {
    const run = await runOf(10, 0)
    expect(run.status).toBe('complete')
    expect(run.steps).toEqual(Array<string>(10).fill('complete'))
    expect(run.stepsTable).toBe(false)
    // Told of its creation, ten steps (the first with the run's first line), the run's end.
    expect(run.calls).toBe(12)
    // A row for each call, one for the delivery, and the alarms set: two at most (see the next test).
    expect(run.deliveries).toBe(1)
    expect(run.rows).toBeGreaterThanOrEqual(run.calls + run.deliveries)
    expect(run.rows).toBeLessThanOrEqual(15)
  })

  it('ten steps that outlast the hold: two calls for each step, still one row written for each call', async () => {
    const run = await runOf(10, 1_500)
    expect(run.status).toBe('complete')
    expect(run.steps).toEqual(Array<string>(10).fill('complete'))
    expect(run.calls).toBe(22)
    expect(run.deliveries).toBe(3)
    // A row for each call, one for each delivery, and the alarms set: seven at most. An event that comes
    // while the tracker is at work leaves the alarm to the turn under way, so fewer can be set.
    expect(run.rows).toBeGreaterThanOrEqual(run.calls + run.deliveries)
    expect(run.rows).toBeLessThanOrEqual(32)
  })
})
