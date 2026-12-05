import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  RunJournal,
  expectedMs,
  journaledHost,
  journaledRun,
  type WorkflowHost,
  type JournalEvent,
  type RunIdentity,
  type RunSink,
} from '../../index.js'
import { capture, held, ID, KEY, passthrough, tick, tracker, want } from '../fixtures/tracker.js'

describe('the journal', () => {
  // A step that fails for good on its first attempt (a non-retryable error, a timeout) is attempt 1, errored.
  it('reports a step that fails for good on its first attempt as attempt 1, errored', async () => {
    const { journal, groups } = capture()
    await journaledHost(passthrough, journal)
      .do('s', { retries: { limit: 3, delay: 1 } }, async () => {
        throw new Error('not retryable')
      })
      .catch(() => {})
    await held()
    const t = tracker()
    for (const g of groups) t.events(g, Date.now())
    const row = t.store.rows.get(KEY)
    want(row?.status === 'errored' && row.attempt === 1, `failed for good on attempt 1: ${JSON.stringify(row)}`) // prettier-ignore
  })

  // A run restarted long after it was created still reports its first line, which is how the tracker knows of the restart (found on a real account: `restart()` keeps the instance's creation time).
  it('reports the first line of a run restarted long after it was created, so its new end replaces the old', async () => {
    const { journal, groups } = capture({ ...ID, createdAt: Date.now() - 3_600_000 })
    await journaledRun(journal, async () => 'again')
    await tick()
    const kinds = groups.flat().map((e) => e.t)
    want(kinds[0] === 'run-start', `an old run's body reported ${kinds} first, want run-start`)
    const t = tracker()
    t.events([{ t: 'run-start', at: 10, expectBy: 99 }], 11)
    t.events([{ t: 'run-end', status: 'complete', output: '"first"', at: 20 }], 21)
    const later = groups.map((g) => g.map((e) => ({ ...e, at: e.at })))
    for (const g of later) t.events(g, Date.now())
    want(t.run.status === 'complete' && t.run.output === '"again"', `restart of an old run: ${t.run.status} ${t.run.output}`) // prettier-ignore
  })

  // A run's end with a huge error and thousands of long step names stays small.
  it("keeps a run's end small, whatever the size of its error and the number of its steps", async () => {
    const { journal, groups } = capture({ ...ID, createdAt: Date.now() })
    for (let i = 0; i < 3000; i++) journal.ref(`step ${i} ${'n'.repeat(200)}`, 'do')
    await journaledRun(journal, async () => {
      throw new Error('y'.repeat(1_000_000))
    }).catch(() => {})
    await tick()
    const sizes = groups.map((g) => JSON.stringify(g).length)
    want(sizes.length === 2 && sizes.every((n) => n < 300_000), `run end events of ${sizes} bytes`)
  })

  // A wait for an event that never comes ends, as failed; stopped by a pause instead, it is waiting again.
  it('ends a wait for an event that never comes as failed, and reopens one a pause stopped', async () => {
    const { journal, groups } = capture()
    const timeout = new Error('waitForEvent timed out')
    const host: WorkflowHost = { ...passthrough, waitForEvent: async () => Promise.reject(timeout) }
    let thrown: unknown
    await journaledHost(host, journal)
      .waitForEvent('approval', { type: 'approval', timeout: 1000 })
      .catch((err) => (thrown = err))
    await held()
    const t = tracker()
    for (const g of groups) t.events(g, Date.now())
    const row = () => t.store.rows.get('event:0:approval')
    want(thrown === timeout, 'the journal swallowed the timeout')
    want(row()?.status === 'errored' && row()?.ended_at !== null, `a timed-out wait is ${row()?.status}`) // prettier-ignore
    const now = Date.now() + 10
    t.events([{ t: 'run-end', status: 'errored', error: { name: 'Error', message: timeout.message }, at: now }], now) // prettier-ignore
    t.probe({ kind: 'paused' }, now + 10_000)
    want(row()?.status === 'waiting' && row()?.ended_at === null, `a wait stopped by a pause is ${row()?.status}`) // prettier-ignore
  })

  // A replay runs the code from the top: every wait the run is past answers at once. Their starts are not reported again, and their ends travel with the run's first line and the next real event, in one call (found on a real account: a 5-minute sleep is replayed, and each replay re-sent every earlier wait).
  it('reports a replay past six waits in two calls, and nothing the tracker did not have', async () => {
    const { journal, groups } = capture({ ...ID, createdAt: Date.now() - 3_600_000 })
    const host = journaledHost(passthrough, journal)
    await journaledRun(journal, async () => {
      for (let i = 0; i < 5; i++) await host.sleep('nap', 60_000)
      await host.waitForEvent('approval', { type: 'approval', timeout: 60_000 })
      await host.do('next', {}, async () => 1)
    })
    await held()
    const kinds = groups.map((g) => g.map((e) => e.t).join(','))
    want(groups.length === 2, `a replay past 6 waits made ${groups.length} calls, want 2: ${kinds}`)
    want(kinds[0] === `run-start,${Array(6).fill('wait-end').join(',')},step-start,step-end`, `a replay's first call: ${kinds[0]}`) // prettier-ignore
    want(
      !groups.flat().some((e) => e.t === 'wait-start'),
      'a replayed wait reported its start again',
    )
    // The tracker that saw the first life is told nothing new by it.
    const t = tracker()
    t.events([{ t: 'run-start', at: 10, expectBy: 99 }], 11)
    for (let i = 0; i < 5; i++) {
      t.events([{ t: 'wait-start', name: 'nap', kind: 'sleep', index: i, until: 100 + i, at: 20 + i, expectBy: 999 }], 20 + i) // prettier-ignore
      t.events([{ t: 'wait-end', name: 'nap', kind: 'sleep', index: i, at: 30 + i, expectBy: 999 }], 30 + i) // prettier-ignore
    }
    const before = JSON.stringify([...t.store.rows.values()].filter((r) => r.kind === 'sleep'))
    t.events(groups[0], Date.now())
    const after = JSON.stringify([...t.store.rows.values()].filter((r) => r.kind === 'sleep'))
    want(before === after, 'a replay changed waits the tracker already had as over')
  })

  // A wait that really waits reports its start, a moment after it began, and its end when it ends.
  it("reports a real wait's start a moment after it began and its end when it ends", async () => {
    const { journal, groups } = capture()
    const slow: WorkflowHost = {
      ...passthrough,
      sleep: () => new Promise((r) => setTimeout(r, 200)),
    }
    const began = Date.now()
    const done = journaledHost(slow, journal).sleep('nap', 60_000)
    await held()
    const first = groups.flat()
    want(first.length === 1 && first[0].t === 'wait-start', `a real wait, 90 ms in: ${first.map((e) => e.t)}`) // prettier-ignore
    const until = first[0]?.t === 'wait-start' ? first[0].until - began : -1
    want(until >= 60_000 && until < 60_040, `a real wait's end is due ${until} ms after it began, want 60000`) // prettier-ignore
    await done
    await tick()
    want(groups.flat().map((e) => e.t).join(',') === 'wait-start,wait-end', `a real wait: ${groups.flat().map((e) => e.t)}`) // prettier-ignore
    // A wait too short to tell from a replay is reported in full.
    const short = capture()
    await journaledHost(passthrough, short.journal).sleep('blink', 20)
    await tick()
    want(short.groups.flat().map((e) => e.t).join(',') === 'wait-start,wait-end', `a 20 ms wait: ${short.groups.flat().map((e) => e.t)}`) // prettier-ignore
  })

  // A `sleepUntil` a replay is past answers at once like any other wait, though its time is long gone.
  it('reports a sleepUntil a replay is past like any other wait it is past', async () => {
    const { journal, groups } = capture()
    const host = journaledHost(passthrough, journal)
    await host.sleepUntil('until', Date.now() - 60_000)
    await host.do('next', {}, async () => 1)
    await held()
    const kinds = groups.map((g) => g.map((e) => e.t).join(','))
    want(kinds[0] === 'wait-end,step-start,step-end' && !groups.flat().some((e) => e.t === 'wait-start'), `a replayed sleepUntil: ${kinds}`) // prettier-ignore
  })

  // A run with more steps than it has calls for: the journal goes quiet, but its end still goes and names every step, so the tracker knows which to look up (found on a real account: the calls count against the workflow's own, and a run that used them up lost its end as well).
  it('goes quiet when a run is out of calls, and still sends an end that names every step', async () => {
    const { journal, groups } = capture(ID, { maxCalls: 7 })
    const host = journaledHost(passthrough, journal)
    await journaledRun(journal, async () => {
      for (let i = 0; i < 20; i++) await host.do(`s${i}`, {}, async () => i)
    })
    await held()
    const end = groups.flat().find((e) => e.t === 'run-end')
    want(groups.length === 8, `a run allowed 7 calls made ${groups.length}, want 7 and its end`)
    want(end?.t === 'run-end' && end.stepKeys?.length === 20, `the end of a run out of calls names ${end?.t === 'run-end' ? end.stepKeys?.length : 'no'} steps, want 20`) // prettier-ignore
    const t = tracker()
    for (const g of groups) t.events(g, Date.now())
    want(t.run.status === 'complete' && t.wantsHistory() && t.delivery().missingSteps.length > 10, `out of calls: ${t.run.status}, wants its record ${t.wantsHistory()}, ${t.delivery().missingSteps.length} named missing`) // prettier-ignore
  })

  // A test session's stand-in for the tracker costs the run no platform call, so it is never cut off.
  it('keeps sending every call to an unmetered sink, where a plain one stops at its limit but gets the run’s end', async () => {
    const calls = { plain: 0, unmetered: 0 }
    const sinkOf = (which: 'plain' | 'unmetered'): RunSink => ({
      ...(which === 'unmetered' && { unmetered: true }),
      async emit() {
        calls[which]++
      },
    })
    for (const which of ['plain', 'unmetered'] as const) {
      const journal = new RunJournal(sinkOf(which), ID, () => {}, { maxCalls: 2 })
      const host = journaledHost(passthrough, journal)
      await journaledRun(journal, async () => {
        for (let i = 0; i < 6; i++) await host.do(`s${i}`, {}, async () => i)
      })
      await held()
    }
    want(
      calls.plain === 3,
      `a plain sink limited to 2 calls got ${calls.plain}, want 2 and the end`,
    )
    want(calls.unmetered > 6, `an unmetered sink got ${calls.unmetered} calls, want every one`)
  })

  // A step or a run that returns what JSON can't hold still succeeds.
  it("lets a step or a run that returns what JSON can't hold succeed", async () => {
    const { journal, groups } = capture({ ...ID, createdAt: Date.now() })
    const circular: Record<string, unknown> = {}
    circular.self = circular
    let out: unknown
    let threw: unknown
    try {
      out = await journaledRun(journal, async () => {
        const n = await journaledHost(passthrough, journal).do('s', {}, async () => ({ n: 10n }))
        return n.n === 10n ? circular : null
      })
    } catch (err) {
      threw = err
    }
    await tick()
    const events = groups.flat()
    want(threw === undefined && out === circular, `a run failed over its journal: ${String(threw)}`)
    want(events.some((e) => e.t === 'step-end' && e.status === 'complete') && events.some((e) => e.t === 'run-end' && e.status === 'complete'), `journal of unserialisable values: ${events.map((e) => e.t)}`) // prettier-ignore
    // An error that can't even be read.
    let rethrown: unknown
    const odd = Object.create(null)
    await journaledRun(capture().journal, async () => {
      throw odd
    }).catch((err) => (rethrown = err))
    want(rethrown === odd, 'the journal replaced what the run threw')
  })

  it.each<[unknown, number]>([
    [1500, 1500],
    ['10 seconds', 10_000],
    ['1 minute', 60_000],
    ['2 hours', 7_200_000],
    ['1 day', 86_400_000],
    ['1 week', 604_800_000],
    ['1 month', 2_592_000_000],
    ['1 year', 31_536_000_000],
    ['500ms', 500],
    ['1.5 s', 1500],
    ['3 mins', 180_000],
    ['1 constructor', -1],
    ['1e3 seconds', 1_000_000],
    ['.5 hours', 1_800_000],
    ['10 hrs', 36_000_000],
    ['10 msecs', 10],
    ['1e999 years', -1],
    [-5, -1],
    ['-5 seconds', -1],
    [`${'1'.repeat(70)} ms`, -1],
    ['soon', -1],
    ['', -1],
    [undefined, -1],
    [Number.NaN, -1],
    [{}, -1],
  ])('reads the duration %j as %d ms, with -1 for one it can not read', (duration, ms) => {
    expect(expectedMs(duration as never, -1)).toBe(ms)
  })

  it('passes every call through to the host as it was given', async () => {
    const calls: unknown[][] = []
    const host: WorkflowHost = {
      do: async (name, config, fn) => (calls.push(['do', name, config]), fn({ attempt: 1 })),
      sleep: async (name, duration) => void calls.push(['sleep', name, duration]),
      sleepUntil: async (name, at) => void calls.push(['sleepUntil', name, at]),
      waitForEvent: async (name, options) => (calls.push(['waitForEvent', name, options]), 'sent' as never), // prettier-ignore
      startWorkflow: async (options) => (calls.push(['startWorkflow', options]), { id: 'i' } as never), // prettier-ignore
      workflowStatus: async (id, options) => (calls.push(['workflowStatus', id, options]), { status: 'running' } as never), // prettier-ignore
      getInstance: async (id, options) => (calls.push(['getInstance', id, options]), null),
      callScript: async (options) => (calls.push(['callScript', options]), 'called'),
    }
    const journaled = journaledHost(host, capture().journal)
    const long = 'n'.repeat(600)
    const at = new Date(0)
    const target = { workflow: 'other' } as never
    expect(await journaled.do(long, undefined, async () => 7)).toBe(7)
    await journaled.sleep('nap', '1 second')
    await journaled.sleepUntil('until', at)
    expect(await journaled.waitForEvent('approval', { type: 'approval' })).toBe('sent')
    await journaled.startWorkflow(target)
    await journaled.workflowStatus('i', target)
    expect(await journaled.getInstance('i', target)).toBeNull()
    expect(await journaled.callScript(target)).toBe('called')
    expect(calls).toEqual([
      ['do', long, undefined],
      ['sleep', 'nap', '1 second'],
      ['sleepUntil', 'until', at],
      ['waitForEvent', 'approval', { type: 'approval' }],
      ['startWorkflow', target],
      ['workflowStatus', 'i', target],
      ['getInstance', 'i', target],
      ['callScript', target],
    ])
  })

  it("works out when a wait ends from a duration in words, and from the platform's own wait when none is given", async () => {
    const { journal, groups } = capture(ID, { waitTimeoutMs: 3_600_000 })
    const never = new Promise<never>(() => {})
    const waiting: WorkflowHost = { ...passthrough, sleep: () => never, waitForEvent: () => never }
    const began = Date.now()
    void journaledHost(waiting, journal).sleep('nap', '10 minutes')
    void journaledHost(waiting, journal).waitForEvent('approval', { type: 'approval' })
    await held()
    const due = groups.flat().map((e) => (e.t === 'wait-start' ? e.until - began : -1))
    expect(due).toHaveLength(2)
    expect(due[0]).toBeGreaterThanOrEqual(600_000)
    expect(due[0]).toBeLessThan(600_050)
    expect(due[1]).toBeGreaterThanOrEqual(3_600_000)
    expect(due[1]).toBeLessThan(3_600_050)
  })

  it('never throws into the run when keeping its isolate alive fails, from a timer as from a call', async () => {
    const sent: JournalEvent[][] = []
    const sink: RunSink = { emit: async (_run, events) => void sent.push(events) }
    const journal = new RunJournal(sink, ID, () => {
      throw new Error('no context to wait in')
    })
    // The first line is held back and goes from a timer; the step's events go from the call itself.
    const out = await journaledRun(journal, () => journaledHost(passthrough, journal).do('s', undefined, async () => 7)) // prettier-ignore
    journal.runStarted()
    await held()
    expect(out).toBe(7)
    expect(sent.flat().map((e) => e.t)).toEqual(['run-start', 'step-start', 'step-end', 'run-end', 'run-start']) // prettier-ignore
    expect(journal.failed).toBeGreaterThan(0)
  })

  it('keeps its defaults for a setting given as undefined', async () => {
    const { journal, groups } = capture(ID, { retry: undefined, maxCalls: undefined, graceMs: 5 })
    await journaledHost(passthrough, journal)
      .do('s', undefined, async () => {
        throw new Error('fails')
      })
      .catch(() => {})
    await held()
    expect(journal.options).toMatchObject({ graceMs: 5, maxCalls: 400, retry: { limit: 5 } })
    expect(groups.flat().map((e) => (e.t === 'step-end' ? e.status : e.t))).toEqual(['step-start', 'retrying', 'errored']) // prettier-ignore
  })

  it('tells a sleep whose duration it can not read from a replay all the same', async () => {
    const past = capture()
    await journaledHost(passthrough, past.journal).sleep('nap', 'a while' as never)
    await journaledHost(passthrough, past.journal).do('next', undefined, async () => 1)
    await held()
    expect(past.groups.map((g) => g.map((e) => e.t).join())).toEqual(['wait-end,step-start,step-end']) // prettier-ignore
    const going = capture()
    const began = Date.now()
    const never: WorkflowHost = { ...passthrough, sleep: () => new Promise<void>(() => {}) }
    void journaledHost(never, going.journal).sleep('nap', 'a while' as never)
    await held()
    const first = going.groups.flat()[0]
    expect(first?.t).toBe('wait-start')
    expect(first?.t === 'wait-start' ? first.until - began : -1).toBeLessThan(100)
  })

  // The platform answers a step that failed for good from its record every time the code is run again. Caught,
  // each would be a call of its own on every replay.
  it('reports the failed steps a replay passes again along with what comes next, not one call each', async () => {
    const { journal, groups } = capture()
    const recorded: WorkflowHost = { ...passthrough, do: async () => Promise.reject(new Error('failed before')) } // prettier-ignore
    const host = journaledHost(recorded, journal)
    await journaledRun(journal, async () => {
      for (let i = 0; i < 5; i++) await host.do(`s${i}`, undefined, async () => i).catch(() => {})
    })
    await held()
    expect(groups.map((g) => g.map((e) => e.t).join())).toEqual([
      'run-start,step-end,step-end,step-end,step-end,step-end',
      'run-end',
    ])
  })

  it('says which run of the code it is, the same in every call', async () => {
    const before = Date.now()
    const runs: RunIdentity[] = []
    const sink: RunSink = { emit: async (run) => void runs.push(run) }
    const journal = new RunJournal(sink, ID, () => {})
    await journaledRun(journal, () => journaledHost(passthrough, journal).do('s', undefined, async () => 1)) // prettier-ignore
    await held()
    expect(runs.length).toBeGreaterThan(1)
    expect(new Set(runs.map((r) => r.codeAt)).size).toBe(1)
    expect(runs[0]!.codeAt).toBeGreaterThanOrEqual(before)
    expect(runs[0]).toMatchObject(ID)
  })

  // It is read in the run's own code, before the platform is called: a long text of digits took seconds.
  it('reads a duration of any length in no time', () => {
    const began = performance.now()
    for (const n of [20_000, 200_000]) expect(expectedMs('1'.repeat(n) + '!', -1)).toBe(-1)
    expect(expectedMs('1'.repeat(40) + '.' + '1'.repeat(20) + 'x', -1)).toBe(-1)
    expect(performance.now() - began).toBeLessThan(100)
  })

  it("lists a run's steps with its end only when the tracker would keep the whole list", async () => {
    for (const [steps, listed] of [
      [20_000, true],
      [20_001, false],
    ] as const) {
      // prettier-ignore
      const { journal, groups } = capture()
      for (let i = 0; i < steps; i++) journal.ref('s', 'do')
      await journal.ended({ output: 1 })
      const end = groups.flat().find((e) => e.t === 'run-end')
      expect(end?.t === 'run-end' && end.stepKeys?.length).toBe(listed ? steps : undefined)
    }
  })
})

describe("a durable step's start", () => {
  afterEach(() => vi.useRealTimers())
  const kinds = (groups: JournalEvent[][]) => groups.map((g) => g.map((e) => e.t).join(','))

  // What the tracker's bill is made of: a quick step is one call, and a run of ten is eleven with its end.
  it('travels with its end when the step is over within a second: ten quick steps are eleven calls', async () => {
    const { journal, groups } = capture()
    const host = journaledHost(passthrough, journal)
    await journaledRun(journal, async () => {
      for (let i = 0; i < 10; i++) await host.do(`s${i}`, {}, async () => i)
    })
    await held()
    expect(kinds(groups)).toEqual([
      'run-start,step-start,step-end',
      ...Array<string>(9).fill('step-start,step-end'),
      'run-end',
    ])
  })

  it('goes on its own after a second when the step is still running', async () => {
    vi.useFakeTimers()
    const { journal, groups } = capture()
    const step = journaledHost(passthrough, journal).do('long', {}, () => new Promise((r) => setTimeout(() => r(1), 5_000))) // prettier-ignore
    await vi.advanceTimersByTimeAsync(999)
    expect(groups).toEqual([])
    await vi.advanceTimersByTimeAsync(1)
    expect(kinds(groups)).toEqual(['step-start'])
    await vi.advanceTimersByTimeAsync(4_000)
    await step
    expect(kinds(groups)).toEqual(['step-start', 'step-end'])
  })

  it('goes with a wait that begins while it is held, ahead of it, and is not sent again', async () => {
    const { journal, groups } = capture()
    const never: WorkflowHost = { ...passthrough, sleep: () => new Promise<void>(() => {}) }
    const gate: { open?: () => void } = {}
    const a = journaledHost(passthrough, journal).do('a', {}, () => new Promise<number>((r) => (gate.open = () => r(1)))) // prettier-ignore
    await tick()
    expect(groups).toEqual([])
    void journaledHost(never, journal).sleep('nap', 60_000)
    // A wait is told from a replayed one before it is reported: longer than a tick, far less than the hold.
    await new Promise((resolve) => setTimeout(resolve, 120))
    expect(kinds(groups)).toEqual(['step-start,wait-start'])
    gate.open?.()
    await a
    await held()
    expect(kinds(groups)).toEqual(['step-start,wait-start', 'step-end'])
    expect(groups.flat().map((e) => ('name' in e ? e.name : ''))).toEqual(['a', 'nap', 'a'])
  })

  it('goes with the end of a step beside it, and its own end follows alone', async () => {
    const { journal, groups } = capture()
    const host = journaledHost(passthrough, journal)
    const gate: { open?: () => void } = {}
    const a = host.do('a', {}, () => new Promise<number>((r) => (gate.open = () => r(1))))
    const b = host.do('b', {}, async () => 2)
    await b
    expect(kinds(groups)).toEqual(['step-start,step-start,step-end'])
    gate.open?.()
    await a
    await held()
    expect(kinds(groups)).toEqual(['step-start,step-start,step-end', 'step-end'])
    expect(groups.flat().map((e) => ('name' in e ? e.name : ''))).toEqual(['a', 'b', 'b', 'a'])
  })

  // A test session's printer costs nothing to call, and the editor shows a step as it starts.
  it('is told at once to a sink whose calls cost nothing', async () => {
    const groups: JournalEvent[][] = []
    const sink: RunSink = {
      unmetered: true,
      emit: async (_run, events) => void groups.push(events),
    }
    const journal = new RunJournal(sink, ID, () => {})
    const gate: { open?: () => void } = {}
    const step = journaledHost(passthrough, journal).do('s', {}, () => new Promise<number>((r) => (gate.open = () => r(1)))) // prettier-ignore
    await tick()
    expect(kinds(groups)).toEqual(['step-start'])
    gate.open?.()
    await step
    expect(kinds(groups)).toEqual(['step-start', 'step-end'])
  })
})
