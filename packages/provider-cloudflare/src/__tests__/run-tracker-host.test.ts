import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  journaledHost,
  journaledRun,
  RunJournal,
  TRACKER_DEFAULTS,
  trackerName,
  type RunDelivery,
  type RunIdentity,
  type WorkflowHost,
} from '@awaitstep/sdk'
import type { DeliveryAnswer } from '../runtime/tracker/run-tracker-object.js'
import { countedSql } from './fixtures/sqlite.js'

// A Worker that runs many workflows' code hosts their runs' trackers itself: the tracker's class as that
// Worker makes it, saying where its namespace is, how a run's instance is asked and where a delivery goes.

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

const { runTracker, trackerFor, trackerSink } =
  await import('../runtime/tracker/run-tracker-object.js')

const RUN = { tenant: 'org-a', workflow: 'wf-1', runId: 'r1' }
const ID: RunIdentity = { ...RUN, deploy: 'dep-1', createdAt: 0 }

const steps: WorkflowHost = {
  do: async (_name, _config, fn) => fn({ attempt: 1 }),
  sleep: async () => {},
  sleepUntil: async () => {},
  waitForEvent: async () => undefined as never,
  startWorkflow: async () => ({ id: 'i' }) as never,
  workflowStatus: async () => ({ status: 'running' }) as never,
  getInstance: async () => null,
  callScript: async () => undefined,
}

/** The host Worker's own env: nothing in it is named as a deployed workflow's Worker names its parts. */
interface HostEnv {
  TRACKERS: unknown
  sent: RunDelivery[]
}

interface Hosted {
  /** How each delivery is answered, well or not; the queue took it unless told otherwise. */
  answer?: (delivery: RunDelivery) => unknown
  /** What the engine says of the run's instance; none: it has no such instance. */
  status?: () => Promise<{ status: string }>
  /** The limits the host sets. */
  config?: Record<string, number | undefined>
}

function hosted(options: Hosted = {}) {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] })
  vi.spyOn(Math, 'random').mockReturnValue(0.5)
  // A hosted tracker never posts anything anywhere.
  const fetched = vi.fn(async () => new Response('no', { status: 500 }))
  vi.stubGlobal('fetch', fetched)
  const named = (name: string) => ({
    name,
    equals: (other: { name: string }) => other.name === name,
  })
  let alarm: ReturnType<typeof setTimeout> | undefined
  const ns = { idFromName: named, get: () => tracker }
  const env: HostEnv = { TRACKERS: ns, sent: [] }
  const asked: Array<{ tenant?: string; workflow: string; id: string }> = []
  const subscribed = vi.fn()
  const Tracker = runTracker<HostEnv>({
    namespace: (given) => given.TRACKERS as never,
    workflow: (_env, run) => ({
      get: async (id: string) => {
        asked.push({ tenant: run.tenant, workflow: run.workflow, id })
        if (!options.status) throw new Error('instance.not_found')
        return { status: options.status, subscribe: subscribed }
      },
    }),
    history: false,
    deliver: async (given, delivery) => {
      given.sent.push(JSON.parse(JSON.stringify(delivery)) as RunDelivery)
      const answer = options.answer ? options.answer(delivery) : { ack: delivery.rev }
      return answer as DeliveryAnswer
    },
    config: options.config ?? { maxDeliveryBytes: 100_000 },
  }) as unknown as new (
    ctx: unknown,
    env: HostEnv,
  ) => {
    cfg: { maxDeliveryBytes: number; sendTimeoutMs: number }
    store: { changedSince(rev: number): Iterable<{ name: string; status: string }> }
    events(run: RunIdentity, events: unknown[]): Promise<void>
    flush(): Promise<{ status: string } | null>
    alarm(): Promise<void>
  }
  const sql = countedSql()
  /** The next write fails, once: storage that is away for a moment. */
  const storage = { failsOnce: false }
  /** How far ahead each alarm was set. */
  const alarms: number[] = []
  const ctx = {
    id: named(trackerName(RUN)),
    storage: {
      sql: {
        exec: (query: string, ...bindings: unknown[]) => {
          if (storage.failsOnce && !/^\s*select/i.test(query)) {
            storage.failsOnce = false
            throw new Error('storage is away')
          }
          return sql.exec(query, ...bindings)
        },
      },
      setAlarm: async (at: number) => {
        alarms.push(at - Date.now())
        clearTimeout(alarm)
        // A timer here cannot wait as long as an alarm can (weeks): past its limit it would fire at once.
        const wait = Math.max(0, at - Date.now())
        if (wait < 2 ** 31) alarm = setTimeout(() => void tracker.alarm(), wait)
      },
      deleteAlarm: async () => clearTimeout(alarm),
      deleteAll: async () => {},
    },
  }
  const tracker = new Tracker(ctx, env)
  /** Lets `ms` pass, alarms and all, a little at a time. */
  const pass = async (ms: number) => {
    const each = Math.max(250, ms / 60)
    for (let at = 0; at < ms; at += each) {
      await vi.advanceTimersByTimeAsync(each)
      await new Promise((resolve) => setImmediate(resolve))
    }
  }
  const stop = () => clearTimeout(alarm)
  return { tracker, env, ns, asked, subscribed, fetched, storage, alarms, pass, stop }
}

describe('a run tracker hosted by a Worker of its own', () => {
  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
  })

  it('takes a run’s journal and hands its deliveries to the host, which acks them, and posts nothing', async () => {
    const h = hosted()
    const createdAt = Date.now()
    await h.tracker.events(ID, [{ t: 'created', at: createdAt, expectBy: createdAt + 30_000 }])
    const journal = new RunJournal(trackerSink(h.ns as never), { ...ID, createdAt }, () => {})
    const flow = journaledHost(steps, journal)
    const done = journaledRun(journal, async () => {
      await flow.do('one', {}, async () => 1)
      await flow.do('two', {}, async () => 2)
      return 'ok'
    })
    await h.pass(30_000)
    await done
    h.stop()

    const last = h.env.sent.at(-1)!
    // Whose run it is and the deploy it is pinned to go with the delivery: the host has nothing else to go by.
    expect(last).toMatchObject({ ...RUN, deploy: 'dep-1', status: 'complete', output: '"ok"' })
    const told = new Map(h.env.sent.flatMap((d) => d.steps.map((s) => [s.name, s.status])))
    expect([...told]).toEqual([
      ['one', 'complete'],
      ['two', 'complete'],
    ])
    expect(h.fetched).not.toHaveBeenCalled()
    // Acked: nothing is sent again however long it waits.
    const sent = h.env.sent.length
    await h.pass(120_000)
    expect(h.env.sent).toHaveLength(sent)
  })

  it('takes no events for a run its own namespace does not name it for', async () => {
    const h = hosted()
    const at = Date.now()
    for (const other of [
      { ...ID, tenant: 'org-b' },
      { ...ID, workflow: 'wf-2' },
      { ...ID, runId: 'r2' },
      { workflow: ID.workflow, runId: ID.runId, createdAt: 0 },
    ]) {
      await h.tracker.events(other, [{ t: 'created', at, expectBy: at + 30_000 }])
    }
    expect(await h.tracker.flush()).toBeNull()
    expect(h.env.sent).toEqual([])
    h.stop()
  })

  it.each([
    ['is still there', async () => ({ status: 'terminated' }), 'terminated'],
    ['has none of it', undefined, 'lost'],
  ] as Array<[string, Hosted['status'], string]>)(
    'asks the host for the run’s instance when told to, and delivers what the engine %s',
    async (_, status, expected) => {
      const h = hosted({ status })
      const at = Date.now()
      await h.tracker.events(ID, [
        { t: 'created', at, expectBy: at + 30_000 },
        { t: 'run-start', at: at + 1, expectBy: at + 60_000 },
      ])
      // A run the engine no longer has is asked about a few times before it is given up on.
      for (let i = 0; i < 8 && h.env.sent.at(-1)?.status !== expected; i++) {
        await h.tracker.flush()
        await h.pass(60_000)
      }
      h.stop()
      // Asked through the host, as the run the tracker holds.
      expect(h.asked[0]).toEqual({ tenant: 'org-a', workflow: 'wf-1', id: 'r1' })
      expect(h.env.sent.at(-1)).toMatchObject({ status: expected })
      // The engine's record of the run is not read where the host says not to.
      expect(h.subscribed).not.toHaveBeenCalled()
    },
  )

  // A host that never answers would leave the tracker at work for good, and one that answers with something
  // else is not a reason for the tracker to stop counting its tries.
  it.each([
    ['could not take', () => ({})],
    ['threw on', () => Promise.reject(new Error('the queue is away'))],
    ['never answers for', () => new Promise(() => {})],
    ['answers nothing for', () => undefined],
    ['answers nonsense for', () => 'ok'],
  ] as Array<[string, Hosted['answer']]>)(
    'sends again, a few seconds on, a delivery the host %s',
    async (_, failing) => {
      let fail = true
      const h = hosted({
        answer: (delivery) => (fail ? failing!(delivery) : { ack: delivery.rev }),
      })
      const at = Date.now()
      await h.tracker.events(ID, [{ t: 'created', at, expectBy: at + 30_000 }])
      await h.pass(5_000)
      const first = h.env.sent.length
      expect(first).toBeGreaterThan(0)
      fail = false
      // A send is given ten seconds, and the first try after a failed one comes seconds later.
      await h.pass(20_000)
      h.stop()
      expect(h.env.sent.length).toBeGreaterThan(first)
    },
  )

  it('tries a run the host refuses again, but far apart', async () => {
    const h = hosted({ answer: () => ({ refused: true }) })
    const at = Date.now()
    await h.tracker.events(ID, [{ t: 'created', at, expectBy: at + 30_000 }])
    await h.pass(5_000)
    expect(h.env.sent).toHaveLength(1)
    await h.pass(50_000)
    expect(h.env.sent).toHaveLength(1)
    await h.pass(300_000)
    h.stop()
    expect(h.env.sent.length).toBeGreaterThan(1)
  })

  // The end of a turn is where the alarm is set and the run saved, and an event that comes while the tracker
  // is at work leaves both to it. A turn that fails must still do them.
  it('sets the alarm for what is due after a flush whose turn failed part way', async () => {
    let meanwhile: (() => Promise<void>) | undefined
    const h = hosted({
      status: async () => {
        await meanwhile?.()
        return { status: 'running' }
      },
    })
    const at = Date.now()
    await h.tracker.events(ID, [{ t: 'created', at, expectBy: at + 30_000 }])
    await h.pass(3_000)
    // Something unsent, due at the tracker's pace some seconds on.
    const now = Date.now()
    await h.tracker.events(ID, [{ t: 'run-start', at: now, expectBy: now + 600_000 }])
    const sent = h.env.sent.length
    expect(h.alarms.at(-1)).toBeGreaterThan(5_000)
    // While the flush asks the engine an event comes, and the write before the send then fails.
    meanwhile = async () => {
      meanwhile = undefined
      const a = { name: 'a', kind: 'do', index: 0, attempt: 1 }
      await h.tracker.events(ID, [
        { t: 'step-start', ...a, at: Date.now(), expectBy: Date.now() + 60_000 },
      ])
      h.storage.failsOnce = true
    }
    expect(await h.tracker.flush()).not.toBeNull()
    expect(h.storage.failsOnce).toBe(false)
    // The send the flush asked for is not left to the alarm that was set before it.
    expect(h.alarms.at(-1)).toBeLessThan(1_000)
    await h.pass(2_000)
    h.stop()
    expect(h.env.sent.length).toBeGreaterThan(sent)
    expect(h.env.sent.at(-1)!.steps.map((step) => step.name)).toEqual(['a'])
  })

  it('goes back to what it last saved when a batch of events could not be kept', async () => {
    const h = hosted()
    const at = Date.now()
    const a = { name: 'a', kind: 'do', index: 0, attempt: 1 }
    const b = { name: 'b', kind: 'do', index: 0, attempt: 1 }
    await h.tracker.events(ID, [
      { t: 'created', at, expectBy: at + 30_000 },
      { t: 'step-start', ...a, at: at + 1, expectBy: at + 60_000 },
    ])
    const steps = () => [...h.tracker.store.changedSince(0)].map((s) => [s.name, s.status])
    expect(steps()).toEqual([['a', 'running']])
    h.storage.failsOnce = true
    await h.tracker.events(ID, [
      { t: 'step-end', ...a, status: 'complete', output: '1', at: at + 2, expectBy: at + 60_000 },
      { t: 'step-start', ...b, at: at + 3, expectBy: at + 60_000 },
    ])
    // Neither half of the batch: the step in the run's row is as it was saved.
    expect(steps()).toEqual([['a', 'running']])
    // And it takes the next one.
    await h.tracker.events(ID, [
      { t: 'step-end', ...a, status: 'complete', output: '1', at: at + 4, expectBy: at + 60_000 },
    ])
    expect(steps()).toEqual([['a', 'complete']])
    h.stop()
  })

  it('runs by the host’s limits where it sets them, and its own otherwise', () => {
    const h = hosted()
    expect(h.tracker.cfg.maxDeliveryBytes).toBe(100_000)
    expect(h.tracker.cfg.sendTimeoutMs).toBe(TRACKER_DEFAULTS.sendTimeoutMs)
    h.stop()
    // A limit named with no value is not a limit set.
    const unset = hosted({ config: { maxDeliveryBytes: undefined } })
    expect(unset.tracker.cfg.maxDeliveryBytes).toBe(TRACKER_DEFAULTS.maxDeliveryBytes)
    unset.stop()
  })

  it('finds a run’s tracker by the same name the tracker checks', () => {
    const got: string[] = []
    const ns = { idFromName: (name: string) => name, get: (id: string) => (got.push(id), {}) }
    trackerFor(ns as never, RUN)
    expect(got).toEqual([trackerName(RUN)])
  })
})
