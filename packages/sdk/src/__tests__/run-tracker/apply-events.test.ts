import { describe, expect, it } from 'vitest'
import { checkDelivery, MAX_RUN_STEPS, type JournalEvent } from '../../index.js'
import { CFG, everyOrder, ID, KEY, permutations, step, tracker, want } from '../fixtures/tracker.js'

describe('applyEvents', () => {
  // A retried step: attempt 1's start and "retrying" end, attempt 2's start and its end, in every order.
  it('ends a retried step complete on attempt 2 in every order its four events can land', async () => {
    const events: JournalEvent[] = [
      { t: 'step-start', ...step, attempt: 1, at: 10, expectBy: 99 },
      { t: 'step-end', ...step, attempt: 1, status: 'retrying', error: { name: 'Error', message: 'first try' }, at: 20, expectBy: 99 }, // prettier-ignore
      { t: 'step-start', ...step, attempt: 2, at: 30, expectBy: 99 },
      { t: 'step-end', ...step, attempt: 2, status: 'complete', output: '"ok"', at: 40, expectBy: 99 }, // prettier-ignore
    ]
    const results = new Set<string>()
    for (const order of permutations([0, 1, 2, 3])) {
      const t = tracker()
      for (const i of order) t.events([events[i]], 100)
      const row = t.store.rows.get(KEY)
      results.add(`${row?.status}/${row?.attempt}/${row?.error ? 'error' : 'none'}/${row?.started_at}/${row?.ended_at}`) // prettier-ignore
    }
    want(
      results.size === 1 && results.has('complete/2/none/10/40'),
      `retried step: ${[...results]}`,
    )
  })

  // A sleep whose end lands before its start: the step is complete, and the run is not left waiting.
  it('completes a sleep and leaves the run running, whichever of its start and end lands first', async () => {
    for (const endFirst of [false, true]) {
      const t = tracker()
      const nap = { name: 'nap', kind: 'sleep' as const, index: 0 }
      const start: JournalEvent = {
        t: 'wait-start',
        ...nap,
        until: 60_000,
        at: 30,
        expectBy: 60_100,
      }
      const end: JournalEvent = { t: 'wait-end', ...nap, at: 60_010, expectBy: 60_110 }
      t.events([{ t: 'step-start', ...step, attempt: 1, at: 10, expectBy: 99 }], 100)
      for (const e of endFirst ? [end, start] : [start, end]) t.events([e], 60_020)
      const row = t.store.rows.get('sleep:0:nap')
      want(
        row?.status === 'complete' && row.wait_until === 60_000 && row.ended_at === 60_010,
        `sleep ${endFirst ? 'end first' : 'in order'}: ${JSON.stringify(row)}`,
      )
      want(t.run.status === 'running', `run left ${t.run.status} after its sleep`)
    }
  })

  // The run's start: its second step's event lands first.
  it("moves the run's start back for an older event, but not where the run is", async () => {
    const t = tracker()
    t.events([{ t: 'step-start', name: 's2', kind: 'do', index: 0, attempt: 1, at: 50, expectBy: 99 }], 100) // prettier-ignore
    t.events([{ t: 'step-start', ...step, attempt: 1, at: 10, expectBy: 99 }], 100)
    want(t.run.startedAt === 10, `run started at ${t.run.startedAt}, want 10`)
    want(t.run.expectBy === 99 && t.run.lastEventAt === 50, 'an older event moved the run back')
  })

  // An instance id used again: a later creation time starts the run over; the one before it is not heard.
  it('starts the run over for an instance id used again, and does not hear the run before it', async () => {
    const t = tracker()
    t.events([{ t: 'step-start', ...step, attempt: 1, at: 10, expectBy: 99 }], 100)
    t.events([{ t: 'run-end', status: 'complete', at: 20 }], 100)
    const first = t.run.generation
    t.events([{ t: 'step-start', name: 'other', kind: 'do', index: 0, attempt: 1, at: 5010, expectBy: 5099 }], 5100, { ...ID, createdAt: 5000 }) // prettier-ignore
    want(t.run.generation > first && t.run.status === 'running', 'a reused id did not start over')
    want(t.store.rows.size === 1 && !t.store.rows.has(KEY), "the old run's steps were kept")
    const rev = t.run.rev
    t.events([{ t: 'step-end', ...step, attempt: 1, status: 'complete', at: 30, expectBy: 99 }], 5200) // prettier-ignore
    want(t.run.rev === rev, 'the run before this one was heard')
  })

  // The start path's own word: late, it does not wipe a finished run; after the end, it is a reused id.
  it("keeps a finished run when the start path's word is late, and starts a new one when it comes after the end", async () => {
    const t = tracker()
    const created = (at: number): JournalEvent => ({ t: 'created', at, expectBy: at + 30_000 })
    t.events([{ t: 'step-start', ...step, attempt: 1, at: 10, expectBy: 99 }], 100)
    t.events([{ t: 'run-end', status: 'complete', at: 20 }], 100)
    t.events([created(5)], 110, { ...ID, createdAt: 0 })
    want(t.run.status === 'complete' && t.store.rows.size === 1, 'a late start-path event wiped a finished run') // prettier-ignore
    t.events([created(9000)], 9001, { ...ID, createdAt: 0 })
    want(t.run.status === 'queued' && t.store.rows.size === 0, 'a start after the end did not start the run over') // prettier-ignore
    t.events([{ t: 'run-start', at: 9010, expectBy: 9100 }], 9011, { ...ID, createdAt: 9005 })
    want(t.run.status === 'running' && t.run.instanceAt === 9005, 'the run did not take over from its start path') // prettier-ignore
  })

  // Replayed waits: a replay emits every past sleep again, with a later clock. Nothing changes.
  it('changes nothing for a wait a replay reports again', async () => {
    const t = tracker()
    const nap = { name: 'nap', kind: 'sleep' as const, index: 0 }
    t.events(
      [
        { t: 'wait-start', ...nap, until: 1000, at: 10, expectBy: 1100 },
        { t: 'wait-end', ...nap, at: 1005, expectBy: 1100 },
        { t: 'step-start', ...step, attempt: 1, at: 1010, expectBy: 2000 },
      ],
      1020,
    )
    const before = JSON.stringify([t.run.rev, t.run.status, t.run.expectBy, [...t.store.rows.values()]]) // prettier-ignore
    t.events(
      [
        { t: 'wait-start', ...nap, until: 9000, at: 8000, expectBy: 9100 },
        { t: 'wait-end', ...nap, at: 8001, expectBy: 8100 },
      ],
      8002,
    )
    const after = JSON.stringify([t.run.rev, t.run.status, t.run.expectBy, [...t.store.rows.values()]]) // prettier-ignore
    want(before === after, 'a replayed wait changed the run')
  })

  // The code run again in the middle of a wait (a resume): the run's first line and the wait's start come again. The run is waiting, not running, and is given the time the wait now has.
  it("puts the run back at a wait reported again while it is going, and leaves the wait's own times", async () => {
    const t = tracker()
    t.events([{ t: 'run-start', at: 10, expectBy: 99 }], 11)
    t.events([{ t: 'wait-start', name: 'nap', kind: 'sleep', index: 0, until: 1000, at: 20, expectBy: 1100 }], 21) // prettier-ignore
    t.events([{ t: 'run-start', at: 500, expectBy: 590 }, { t: 'wait-start', name: 'nap', kind: 'sleep', index: 0, until: 1500, at: 550, expectBy: 1600 }], 551) // prettier-ignore
    const nap = t.store.rows.get('sleep:0:nap')
    want(t.run.status === 'waiting' && t.run.expectBy === 1600, `a wait reported again mid-wait: ${t.run.status}, next due ${t.run.expectBy}`) // prettier-ignore
    want(
      nap?.wait_until === 1000 && nap.started_at === 20,
      'a wait reported again moved its own times',
    )
    // Once the wait is over, the same start again (a later replay) changes nothing.
    t.events(
      [{ t: 'wait-end', name: 'nap', kind: 'sleep', index: 0, at: 1400, expectBy: 1490 }],
      1401,
    )
    t.events([{ t: 'step-start', ...step, attempt: 1, at: 1410, expectBy: 2000 }], 1411)
    t.events([{ t: 'wait-start', name: 'nap', kind: 'sleep', index: 0, until: 9000, at: 1420, expectBy: 9100 }], 1421) // prettier-ignore
    want(t.run.status === 'running' && t.run.expectBy === 2000, `a finished wait's start again: ${t.run.status} ${t.run.expectBy}`) // prettier-ignore
  })

  // A step's events in every order a race allows.
  it("merges a step's events to one result in every order a race allows", async () => {
    const start = (attempt: number, at: number): JournalEvent => ({ t: 'step-start', ...step, attempt, at, expectBy: 99 }) // prettier-ignore
    const retrying: JournalEvent = { t: 'step-end', ...step, attempt: 1, status: 'retrying', at: 20, expectBy: 99 } // prettier-ignore
    const nap = { name: 'nap', kind: 'sleep' as const, index: 0 }
    const cases: Record<string, [JournalEvent[], string, string]> = {
      // A "retrying" end and its own start.
      retryThenStart: [[start(1, 10), retrying], KEY, 'retrying/1/10/null/null'],
      nextAttemptStarted: [[start(1, 10), retrying, start(2, 30)], KEY, 'running/2/10/null/null'],
      // Attempt 1 timed out, attempt 2 started, and attempt 1's code finished after that.
      timedOutAttemptEndsLate: [
        [start(1, 10), start(2, 30), { t: 'step-end', ...step, attempt: 1, status: 'complete', at: 50, expectBy: 99 }], // prettier-ignore
        KEY,
        'running/2/10/null/null',
      ],
      // A wait, and a replay reporting it again from a later clock.
      replayedWait: [
        [
          { t: 'wait-start', ...nap, until: 1000, at: 10, expectBy: 1100 },
          { t: 'wait-end', ...nap, at: 1005, expectBy: 1100 },
          { t: 'wait-start', ...nap, until: 9000, at: 8000, expectBy: 9100 },
          { t: 'wait-end', ...nap, at: 8001, expectBy: 8100 },
        ],
        'sleep:0:nap',
        'complete/0/10/1005/1000',
      ],
    }
    for (const [name, [events, key, expected]] of Object.entries(cases)) {
      const got = everyOrder(events, key)
      want(got.length === 1 && got[0] === expected, `${name}: ${got}, want ${expected}`)
    }
  })

  // The start path creates a run under an id whose old run we hold as lost: the new run is watched.
  it('watches a new run created under the id of a run held as lost', async () => {
    const t = tracker()
    t.events([{ t: 'step-start', ...step, attempt: 1, at: 0, expectBy: 100 }], 0)
    for (let i = 1; i <= 3; i++) t.probe({ kind: 'unread' }, 1000 * i)
    const old = t.run.generation
    t.events([{ t: 'created', at: 50_000, expectBy: 80_000 }], 50_001, { ...ID, createdAt: 0 })
    want(t.run.status === 'queued' && t.run.generation > old && t.store.rows.size === 0, `a new run under a lost run's id is ${t.run.status}`) // prettier-ignore
    // The start path's word is stamped before the run is created, so it is never newer than the run's own events.
    const same = tracker()
    same.events([{ t: 'step-start', ...step, attempt: 1, at: 100, expectBy: 200 }], 100)
    same.events([{ t: 'created', at: 90, expectBy: 30_090 }], 5000, { ...ID, createdAt: 0 })
    want(same.run.status === 'running' && same.store.rows.size === 1, "the start path's late word wiped its own run") // prettier-ignore
  })

  // A replay rethrows a failure the run caught the first time: the same end again is not news.
  it('does not take the same end again, from a replay rethrowing a caught failure, as news', async () => {
    const boom = { name: 'Error', message: 'caught by the run' }
    const t = tracker()
    t.events(
      [
        { t: 'step-start', ...step, attempt: 1, at: 10, expectBy: 99 },
        {
          t: 'step-end',
          ...step,
          attempt: 1,
          status: 'errored',
          error: boom,
          at: 20,
          expectBy: 99,
        },
      ],
      100,
    )
    const rev = t.run.rev
    t.events([{ t: 'step-end', ...step, attempt: 1, status: 'errored', error: boom, at: 5000, expectBy: 5099 }], 5001) // prettier-ignore
    want(t.run.rev === rev && t.store.rows.get(KEY)?.ended_at === 20, 'a replayed failure moved the step') // prettier-ignore
  })

  // Restarted: the new life's steps start over, in whatever order its events land, and the life before is not heard.
  it("starts a restarted run's steps over in whatever order its events land, and drops the life before", async () => {
    const t = tracker()
    t.events(
      [
        { t: 'step-start', ...step, attempt: 1, at: 10, expectBy: 99 },
        { t: 'step-end', ...step, attempt: 1, status: 'retrying', at: 20, expectBy: 99 },
        { t: 'step-start', ...step, attempt: 2, at: 30, expectBy: 99 },
        { t: 'step-end', ...step, attempt: 2, status: 'complete', output: '"old"', at: 40, expectBy: 99 }, // prettier-ignore
        { t: 'run-end', status: 'complete', at: 50 },
      ],
      100,
    )
    t.events([{ t: 'run-start', at: 1000, expectBy: 1100 }], 1001)
    t.events([{ t: 'step-end', ...step, attempt: 1, status: 'complete', output: '"new"', at: 1020, expectBy: 1100 }], 1030) // prettier-ignore
    t.events([{ t: 'step-start', ...step, attempt: 1, at: 1010, expectBy: 1100 }], 1031)
    t.events([{ t: 'step-end', ...step, attempt: 2, status: 'complete', output: '"stale"', at: 45, expectBy: 99 }], 1032) // prettier-ignore
    const r = t.store.rows.get(KEY)
    want(`${r?.status}/${r?.attempt}/${r?.output}/${r?.started_at}/${r?.ended_at}` === 'complete/1/"new"/1010/1020', `a restarted step: ${JSON.stringify(r)}`) // prettier-ignore
  })

  // The code that was stopped says so last, and its word can land after the code that went on has spoken.
  it('does not take an errored end from a run of the code that has since started again as the end', () => {
    const nap = { name: 'nap', kind: 'sleep' as const, index: 0 }
    const abort = { name: 'Error', message: 'Aborting engine: User called pause' }
    for (const says of [true, false]) {
      const t = tracker()
      const old = says ? { ...ID, codeAt: 5 } : ID
      const next = says ? { ...ID, codeAt: 124_000 } : ID
      t.events([{ t: 'run-start', at: 5, expectBy: 30_000 }, { t: 'wait-start', ...nap, until: 600_000, at: 10, expectBy: 630_000 }], 11, old) // prettier-ignore
      t.events([{ t: 'run-start', at: 124_000, expectBy: 154_000 }, { t: 'wait-start', ...nap, until: 724_050, at: 124_050, expectBy: 754_050 }], 124_060, next) // prettier-ignore
      t.events([{ t: 'run-end', status: 'errored', error: abort, at: 120_000 }], 124_070, old)
      want(t.run.heldEnd === null && t.run.confirmAt === null && t.run.status === 'waiting', `a stale end, journal ${says ? 'saying' : 'not saying'} which run of the code: held ${JSON.stringify(t.run.heldEnd)}, ${t.run.status}`) // prettier-ignore
    }
  })

  it('has a restarted run that goes straight into a wait as waiting', () => {
    const t = tracker()
    t.events([{ t: 'run-start', at: 10, expectBy: 99 }], 11)
    t.events([{ t: 'run-end', status: 'complete', at: 20 }], 21)
    t.events(
      [
        { t: 'run-start', at: 5000, expectBy: 35_000 },
        { t: 'wait-start', name: 'nap', kind: 'sleep', index: 0, until: 65_050, at: 5050, expectBy: 95_050 }, // prettier-ignore
      ],
      5100,
    )
    expect(t.run).toMatchObject({ status: 'waiting', statusAt: 5050, restartedAt: 20 })
  })

  it('has a wait of the life before a restart as waiting, not running, when the new life reaches it', () => {
    const nap = { name: 'nap', kind: 'sleep' as const, index: 0 }
    const t = tracker()
    t.events(
      [
        { t: 'run-start', at: 10, expectBy: 99 },
        { t: 'wait-start', ...nap, until: 15, at: 11, expectBy: 99 },
        { t: 'wait-end', ...nap, at: 15, expectBy: 99 },
        { t: 'run-end', status: 'complete', at: 20 },
      ],
      21,
    )
    t.events(
      [
        { t: 'run-start', at: 5000, expectBy: 35_000 },
        { t: 'wait-start', ...nap, until: 65_050, at: 5050, expectBy: 95_050 },
      ],
      5100,
    )
    expect(t.store.rows.get('sleep:0:nap')).toMatchObject({ status: 'waiting', started_at: 5050, ended_at: null, wait_until: 65_050 }) // prettier-ignore
  })

  describe('a durable step that had completed, run again by a later run of the code', () => {
    const nap = { name: 'nap', kind: 'sleep' as const, index: 0 }
    const later = { name: 'later', kind: 'do' as const, index: 0 }
    const first = { ...ID, codeAt: 5 }
    const second = { ...ID, codeAt: 5000 }
    const life1: JournalEvent[] = [
      { t: 'run-start', at: 5, expectBy: 99 },
      { t: 'step-start', ...step, attempt: 1, at: 10, expectBy: 99 },
      { t: 'step-end', ...step, attempt: 1, status: 'complete', output: '"old"', at: 20, expectBy: 99 }, // prettier-ignore
      { t: 'step-start', ...later, attempt: 1, at: 22, expectBy: 99 },
      { t: 'step-end', ...later, attempt: 1, status: 'complete', output: '"old"', at: 26, expectBy: 99 }, // prettier-ignore
      { t: 'wait-start', ...nap, until: 60_030, at: 30, expectBy: 90_030 },
    ]
    /** Ran two steps, went into a sleep and was paused there. */
    const paused = (events = life1) => {
      const t = tracker()
      for (const e of events) t.events([e], 31, first)
      t.probe({ kind: 'paused' }, 1000)
      return t
    }
    const again = (which: typeof step): JournalEvent[] => [
      { t: 'step-start', ...which, attempt: 1, at: 5010, expectBy: 9000 },
      { t: 'step-end', ...which, attempt: 1, status: 'complete', output: '"new"', at: 5020, expectBy: 9000 }, // prettier-ignore
    ]
    const row = (t: ReturnType<typeof tracker>, key = KEY) => {
      const r = t.store.rows.get(key)
      return `${r?.status}/${r?.attempt}/${r?.output}/${r?.started_at}/${r?.ended_at}`
    }

    // On a real account a paused run restarted from the platform's side went on as if resumed: its first step
    // kept the start of its first life with the end of its second, 94 seconds apart.
    it('is a restart when it is the run’s first step: its steps start over, whichever event lands first', () => {
      for (const order of permutations([0, 1])) {
        const t = paused()
        t.events([{ t: 'run-start', at: 5000, expectBy: 9000 }], 5001, second)
        for (const i of order) t.events([again(step)[i]!], 5100, second)
        want(row(t) === 'complete/1/"new"/5010/5020', `order ${order}: ${row(t)}`)
        want(t.run.restartedAt === 4999, `order ${order}: restarted at ${t.run.restartedAt}`)
        // The wait it comes to next is this life's, not the one it was paused in.
        t.events([{ t: 'wait-start', ...nap, until: 65_030, at: 5030, expectBy: 95_030 }], 5101, second) // prettier-ignore
        expect(t.store.rows.get('sleep:0:nap')).toMatchObject({ status: 'waiting', started_at: 5030, wait_until: 65_030 }) // prettier-ignore
      }
    })

    // One step run twice is no restart: 1 run in 10,000 on a real account lost a step when it was taken for one.
    it('starts that step alone over when it is a later one: nothing is dropped, and the run is not restarted', () => {
      const t = paused()
      t.events([{ t: 'run-start', at: 5000, expectBy: 9000 }, ...again(later)], 5100, second)
      expect(row(t, 'do:0:later')).toBe('complete/1/"new"/5010/5020')
      expect(t.run.restartedAt).toBe(0)
      expect(row(t)).toBe('complete/1/"old"/10/20')
      expect(t.store.rows.get('sleep:0:nap')).toMatchObject({ status: 'waiting', started_at: 30 })
      // A step of the run of the code before, landing late, is still taken.
      const late = { name: 'late', kind: 'do' as const, index: 0 }
      t.events([{ t: 'step-end', ...late, attempt: 1, status: 'complete', at: 25, expectBy: 99 }], 5101, first) // prettier-ignore
      expect(t.store.rows.get('do:0:late')).toMatchObject({ status: 'complete', ended_at: 25 })
    })

    it('knows the first step by when it started, not by which was heard of first', () => {
      const t = paused([life1[0]!, life1[3]!, life1[4]!, life1[1]!, life1[2]!, life1[5]!])
      t.events([{ t: 'run-start', at: 5000, expectBy: 9000 }, ...again(later)], 5100, second)
      expect(t.run.restartedAt).toBe(0)
      t.events(again(step), 5101, second)
      expect(t.run.restartedAt).toBe(4999)
    })

    // The code run from the top again is how a run goes on after a pause: its kept steps say nothing.
    it('is not what a resume is: a wait reported again starts nothing over', () => {
      const t = paused()
      t.events(
        [
          { t: 'run-start', at: 5000, expectBy: 9000 },
          { t: 'wait-start', ...nap, until: 64_030, at: 5030, expectBy: 94_030 },
        ],
        5100,
        second,
      )
      expect(row(t)).toBe('complete/1/"old"/10/20')
      expect(t.run.restartedAt).toBe(0)
      expect(t.store.rows.get('sleep:0:nap')).toMatchObject({ started_at: 30 })
    })

    it('is not seen in a step’s own late events from the run of the code it ran in', () => {
      const t = paused()
      t.events([{ ...again(step)[0]!, at: 12 }], 5100, first)
      expect(row(t)).toBe('complete/1/"old"/10/20')
      expect(t.run.restartedAt).toBe(0)
    })
  })

  // A platform stops a wait's clock while its run is paused (seen on a Cloudflare account for a sleep), so the
  // time first given for the wait's end is too early once the run goes on.
  describe('a wait the run was paused in', () => {
    const nap = { name: 'nap', kind: 'sleep' as const, index: 0 }
    const MIN = 60_000
    const abort = { name: 'Error', message: 'Aborting engine: User called pause' }
    /** A 10-minute sleep begun at 0, stopped at minute 2 and found paused when the held end is asked about. */
    const pausedAtTwo = () => {
      const t = tracker()
      t.events([{ t: 'run-start', at: 0, expectBy: 30_000 }], 1)
      t.events([{ t: 'wait-start', ...nap, until: 10 * MIN, at: 10, expectBy: 10 * MIN + 30_000 }], 11) // prettier-ignore
      t.events([{ t: 'run-end', status: 'errored', error: abort, at: 2 * MIN }], 2 * MIN + 1)
      t.probe({ kind: 'paused' }, 2 * MIN + 10_000)
      return t
    }
    /** What the run's code reports when it is run again at `at`: its first line, and the whole wait from there. */
    const again = (at: number): JournalEvent[] => [
      { t: 'run-start', at, expectBy: at + 30_000 },
      { t: 'wait-start', ...nap, until: at + 50 + 10 * MIN, at: at + 50, expectBy: at + 50 + 10 * MIN + 30_000 }, // prettier-ignore
    ]
    const until = (t: ReturnType<typeof tracker>) => t.store.rows.get('sleep:0:nap')?.wait_until

    it('ends later by as long as the pause was', () => {
      const t = pausedAtTwo()
      t.events(again(32 * MIN), 32 * MIN + 60)
      expect(until(t)).toBe(40 * MIN)
      expect(t.run.status).toBe('waiting')
      expect(t.delivery().steps.find((s) => s.key === 'sleep:0:nap')?.waitUntil).toBe(40 * MIN)
    })

    it('is moved the same whether its first line and the wait come in one call or two', () => {
      const t = pausedAtTwo()
      const [first, wait] = again(32 * MIN)
      t.events([first!], 32 * MIN + 1)
      t.events([wait!], 32 * MIN + 60)
      expect(until(t)).toBe(40 * MIN)
    })

    it('is moved when the platform says the run is going before the run does', () => {
      const t = pausedAtTwo()
      t.probe({ kind: 'alive', status: 'running' }, 32 * MIN + 300)
      t.events(again(32 * MIN), 32 * MIN + 310)
      expect(until(t)).toBe(40 * MIN)
    })

    it('is moved for a pause that was over before the platform was asked', () => {
      const t = tracker()
      t.events([{ t: 'wait-start', ...nap, until: 10 * MIN, at: 10, expectBy: 10 * MIN + 30_000 }], 11) // prettier-ignore
      t.events([{ t: 'run-end', status: 'errored', error: abort, at: 2 * MIN }], 2 * MIN + 1)
      t.events(again(2 * MIN + 4000), 2 * MIN + 4060)
      expect(t.run.heldEnd).toBeNull()
      expect(until(t)).toBe(10 * MIN + 4000)
    })

    it('is never moved past the time the code now gives (a sleepUntil reports the same time again)', () => {
      const t = pausedAtTwo()
      const at = 32 * MIN
      t.events(
        [{ t: 'wait-start', ...nap, until: 10 * MIN, at, expectBy: 10 * MIN + 30_000 }],
        at + 1,
      )
      expect(until(t)).toBe(10 * MIN)
    })

    it('is not moved again by a later replay, which counts the whole wait from its own clock', () => {
      const t = pausedAtTwo()
      t.events(again(32 * MIN), 32 * MIN + 60)
      t.events(again(35 * MIN), 35 * MIN + 60)
      expect(until(t)).toBe(40 * MIN)
    })

    it('is moved again by a second pause', () => {
      const t = pausedAtTwo()
      t.events(again(32 * MIN), 32 * MIN + 60)
      t.events([{ t: 'run-end', status: 'errored', error: abort, at: 34 * MIN }], 34 * MIN + 1)
      t.probe({ kind: 'paused' }, 34 * MIN + 10_000)
      t.events(again(39 * MIN), 39 * MIN + 60)
      expect(until(t)).toBe(45 * MIN)
    })

    it('is moved once, however often the same words land', () => {
      const t = pausedAtTwo()
      t.events(again(32 * MIN), 32 * MIN + 60)
      t.events(again(32 * MIN), 32 * MIN + 70)
      expect(until(t)).toBe(40 * MIN)
    })

    it('is not moved again when the code is run again seconds after the resume', () => {
      const t = pausedAtTwo()
      t.events(again(32 * MIN), 32 * MIN + 60)
      t.events(again(32 * MIN + 5000), 32 * MIN + 5060)
      expect(until(t)).toBe(40 * MIN)
    })

    it('leaves a wait that began after the resume where it is', () => {
      const t = pausedAtTwo()
      t.events(again(32 * MIN), 32 * MIN + 60)
      const later = { name: 'later', kind: 'sleep' as const, index: 0 }
      const at = 32 * MIN + 100
      t.events([{ t: 'wait-start', ...later, until: at + MIN, at, expectBy: at + MIN + 30_000 }], at + 1) // prettier-ignore
      t.events([{ t: 'run-start', at: at + 5000, expectBy: at + 35_000 }, { t: 'wait-start', ...later, until: at + 5050 + MIN, at: at + 5050, expectBy: at + 5050 + MIN + 30_000 }], at + 5060) // prettier-ignore
      expect(t.store.rows.get('sleep:0:later')?.wait_until).toBe(at + MIN)
    })

    it('is moved when the wait lands before the first line of the code that reports it', () => {
      const t = pausedAtTwo()
      const [first, wait] = again(32 * MIN)
      t.events([wait!], 32 * MIN + 60)
      t.events([first!], 32 * MIN + 61)
      // The wait's own time stood in for the resume: 50 ms after the code's first line.
      expect(until(t)).toBe(40 * MIN + 50)
    })

    it('is moved for a run that was lost sight of while it was paused', () => {
      const t = pausedAtTwo()
      for (let i = 1; i <= 3; i++) t.probe({ kind: 'unread' }, 3 * MIN + i * 1000)
      expect(t.run.status).toBe('lost')
      t.events(again(32 * MIN), 32 * MIN + 60)
      expect(until(t)).toBe(40 * MIN)
      expect(t.run.status).toBe('waiting')
    })

    // A pause asked for in the middle of a step lets the step finish: the platform already says paused, and
    // the step's end comes after. That is not the run going on.
    it('stays paused when the step the pause waited for ends, and is moved by the real resume', () => {
      const t = tracker()
      const id = { ...ID, codeAt: 5 }
      t.events([{ t: 'run-start', at: 5, expectBy: 30_000 }], 6, id)
      t.events([{ t: 'wait-start', ...nap, until: 10 * MIN, at: 10, expectBy: 10 * MIN + 30_000 }], 11, id) // prettier-ignore
      t.events([{ t: 'step-start', ...step, attempt: 1, at: 20, expectBy: 9 * MIN }], 21, id)
      t.probe({ kind: 'paused' }, MIN)
      t.events([{ t: 'step-end', ...step, attempt: 1, status: 'complete', at: MIN + 2000, expectBy: MIN + 32_000 }], MIN + 2001, id) // prettier-ignore
      expect(t.run.status).toBe('paused')
      expect(t.run.resumedAt).toBeLessThan(t.run.pausedAt)
      expect(t.store.rows.get(KEY)?.status).toBe('complete')
      t.events(again(20 * MIN), 20 * MIN + 60, { ...ID, codeAt: 20 * MIN })
      expect(until(t)).toBe(29 * MIN)
      expect(t.run.status).toBe('waiting')
    })

    it('keeps the time a pause was first learned of when the platform says paused again', () => {
      const t = pausedAtTwo()
      t.probe({ kind: 'paused' }, 5 * MIN)
      t.probe({ kind: 'paused' }, 20 * MIN)
      expect(t.run.pausedAt).toBe(2 * MIN)
    })

    it('counts the pause of a run found paused after its end', () => {
      const t = tracker()
      t.events([{ t: 'wait-start', ...nap, until: 10 * MIN, at: 10, expectBy: 10 * MIN + 30_000 }], 11) // prettier-ignore
      t.probe({ kind: 'ended', status: 'terminated' }, MIN)
      // Said to be going after all (a restart), twice, and paused.
      t.probe({ kind: 'paused' }, 2 * MIN)
      t.probe({ kind: 'paused' }, 2 * MIN + 10_000)
      expect(t.run.status).toBe('paused')
      expect(t.run.pausedAt).toBe(2 * MIN + 10_000)
    })

    it('says nothing about the waits of the life after a restart', () => {
      const t = pausedAtTwo()
      t.events(again(32 * MIN), 32 * MIN + 60)
      t.events([{ t: 'run-end', status: 'complete', at: 41 * MIN }], 41 * MIN + 1)
      t.events(again(50 * MIN), 50 * MIN + 60)
      expect(t.run).toMatchObject({ status: 'waiting', pausedAt: 0, resumedAt: 0 })
      expect(until(t)).toBe(60 * MIN + 50)
    })

    it('keeps its first time when the run was not paused', () => {
      const t = tracker()
      t.events([{ t: 'wait-start', ...nap, until: 10 * MIN, at: 10, expectBy: 10 * MIN + 30_000 }], 11) // prettier-ignore
      t.events(again(6 * MIN), 6 * MIN + 60)
      expect(until(t)).toBe(10 * MIN)
    })
  })

  describe('a batch that is not what it says', () => {
    const going = () => {
      const t = tracker()
      t.events([{ t: 'run-start', at: 1010, expectBy: 31_010 }, { t: 'wait-start', name: 'nap', kind: 'sleep', index: 0, until: 601_010, at: 1020, expectBy: 631_010 }], 1030) // prettier-ignore
      return t
    }
    const snapshot = (t: ReturnType<typeof tracker>) => JSON.stringify([t.run, [...t.store.rows]])

    // Taken, it emptied the record and put the run past every real word after it, and past the app's check.
    it('does not start a run over for a creation time well ahead of the clock', () => {
      const t = going()
      const before = snapshot(t)
      for (const createdAt of [Number.MAX_SAFE_INTEGER, 1030 + 3_600_000])
        t.events([{ t: 'run-start', at: 2000, expectBy: 32_000 }], 2000, { ...ID, createdAt })
      expect(snapshot(t)).toBe(before)
      t.events([{ t: 'wait-end', name: 'nap', kind: 'sleep', index: 0, at: 601_010, expectBy: 631_010 }], 601_011) // prettier-ignore
      expect(t.store.rows.get('sleep:0:nap')?.status).toBe('complete')
      expect(checkDelivery(JSON.parse(JSON.stringify(t.delivery())), 601_011)).not.toBeNull()
    })

    it("does not empty a run that is going on the start path's word", () => {
      const t = going()
      const before = snapshot(t)
      t.events([{ t: 'created', at: 300_000, expectBy: 330_000 }], 300_001, { ...ID, createdAt: 0 })
      expect(snapshot(t)).toBe(before)
    })

    // A platform that gives no creation time: its run's words after a long wait are still that run's.
    it('does not take a batch with no creation time and no start as a new run', () => {
      const t = going()
      const generation = t.run.generation
      t.events([{ t: 'run-start', at: 601_000, expectBy: 631_000 }, { t: 'wait-end', name: 'nap', kind: 'sleep', index: 0, at: 601_010, expectBy: 631_010 }], 601_011, { ...ID, createdAt: 0 }) // prettier-ignore
      expect(t.run.generation).toBe(generation)
      expect(t.store.rows.get('sleep:0:nap')?.status).toBe('complete')
    })

    it.each<[string, Record<string, unknown>]>([
      ['another workflow', { workflow: 'other' }],
      ['another run', { runId: 'r2' }],
      ['a tenant', { tenant: 't' }],
      ['an empty tenant', { tenant: '' }],
      ['a workflow name past the kept length', { workflow: 'w'.repeat(257) }],
      ['a run id that is no text', { runId: 7 }],
      ['an empty run id', { runId: '' }],
      ['a NUL in the workflow', { workflow: 'a\0b' }],
    ])('leaves the run as it is for a batch naming %s', (_what, part) => {
      const t = going()
      const before = snapshot(t)
      t.events([{ t: 'run-end', status: 'complete', at: 2000 }], 2001, { ...ID, ...part } as never)
      expect(snapshot(t)).toBe(before)
      const fresh = tracker()
      fresh.events([{ t: 'run-start', at: 10, expectBy: 99 }], 11, { ...ID, ...part } as never)
      const named = part.workflow === 'other' || part.runId === 'r2' || part.tenant === 't'
      expect(fresh.run === undefined).toBe(!named)
    })

    it('takes what is no batch at all without throwing', () => {
      const t = going()
      const before = snapshot(t)
      t.events(null as never, 2000)
      t.events({ length: 1 } as never, 2000)
      t.events([{ t: 'run-start', at: 2000, expectBy: 2100 }], 2000, null as never)
      expect(snapshot(t)).toBe(before)
    })

    it('expects nothing, and has no wait end, further off than a platform lets a run wait', () => {
      const t = tracker()
      const now = 1_796_408_430_000
      const far = now + 400 * 24 * 3_600_000
      t.events(
        [
          { t: 'run-start', at: now, expectBy: Number.MAX_SAFE_INTEGER },
          { t: 'wait-start', name: 'nap', kind: 'sleep', index: 0, until: 1e300, at: now, expectBy: 1e300 }, // prettier-ignore
        ],
        now,
        { ...ID, createdAt: now },
      )
      expect(t.store.rows.get('sleep:0:nap')?.wait_until).toBe(far)
      expect(t.run.expiresAt).toBe(far + CFG.maxAgeMs)
      expect(Number.isNaN(new Date(t.run.expiresAt).getTime())).toBe(false)
      expect(checkDelivery(JSON.parse(JSON.stringify(t.delivery())), now)).not.toBeNull()
    })

    it('keeps no more steps for one run than the app takes a count of', () => {
      const t = tracker()
      const batch = (from: number, n: number): JournalEvent[] =>
        Array.from({ length: n }, (_, i) => ({ t: 'step-start', name: 's', kind: 'do', index: from + i, attempt: 1, at: 2000, expectBy: 2100 })) // prettier-ignore
      t.events(batch(0, MAX_RUN_STEPS), 2000)
      t.events(batch(MAX_RUN_STEPS, 5), 2001)
      t.events([{ t: 'step-start', name: 'late', kind: 'do', index: 0, attempt: 1, at: 5000, expectBy: 5100 }], 5001) // prettier-ignore
      expect(t.run.stepCount).toBe(MAX_RUN_STEPS)
      expect(t.store.rows.size).toBe(MAX_RUN_STEPS)
      // The run is still followed.
      expect(t.run.lastEventAt).toBe(5000)
      expect(checkDelivery(JSON.parse(JSON.stringify(t.delivery())), 5001)).not.toBeNull()
    })
  })
})
