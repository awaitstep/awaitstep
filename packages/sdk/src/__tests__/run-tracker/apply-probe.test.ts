import { describe, expect, it } from 'vitest'
import { checkDelivery, type JournalEvent } from '../../index.js'
import { ID, CFG, KEY, step, tracker, want } from '../fixtures/tracker.js'

describe('applyProbe', () => {
  // An errored end is held. The platform says paused: no end, and the step the pause interrupted is running again, not failed. The platform says terminated: that is the end, and the step is unknown.
  it('holds an errored end until the platform says what it was: a pause, a terminate or a failure', async () => {
    const abort = { name: 'Error', message: 'Aborting engine: User called pause' }
    const held = () => {
      const t = tracker()
      t.events(
        [
          { t: 'step-start', ...step, attempt: 1, at: 10, expectBy: 99 },
          { t: 'step-end', ...step, attempt: 1, status: 'errored', error: abort, at: 20, expectBy: 99 }, // prettier-ignore
          { t: 'run-end', status: 'errored', error: abort, at: 20 },
        ],
        100,
      )
      return t
    }
    const paused = held()
    want(paused.run.status === 'running' && !!paused.run.heldEnd, 'an errored end was not held')
    want(paused.run.confirmAt === 100 + CFG.confirmDelayMs, 'no time set to confirm the end')
    paused.probe({ kind: 'paused' }, 10_100)
    want(paused.run.status === 'paused' && !paused.run.heldEnd, `paused: ${paused.run.status}`)
    want(paused.store.rows.get(KEY)?.status === 'running', 'the paused step is shown as failed')
    // Resumed: the step runs again from attempt 1 and the run completes.
    paused.events(
      [
        { t: 'step-start', ...step, attempt: 1, at: 20_000, expectBy: 20_099 },
        { t: 'step-end', ...step, attempt: 1, status: 'complete', at: 20_010, expectBy: 20_099 },
        { t: 'run-end', status: 'complete', at: 20_020 },
      ],
      20_030,
    )
    want(paused.run.status === 'complete' && paused.store.rows.get(KEY)?.status === 'complete', 'paused then resumed did not complete') // prettier-ignore

    const terminated = held()
    terminated.probe({ kind: 'ended', status: 'terminated' }, 10_100)
    want(terminated.run.status === 'terminated' && terminated.run.endedBy === 'platform', 'terminated not taken from the platform') // prettier-ignore
    want(terminated.delivery().steps[0]?.status === 'unknown', 'a terminated step is not unknown')

    const failed = held()
    failed.probe({ kind: 'ended', status: 'errored', error: { name: 'Error', message: 'short' } }, 10_100) // prettier-ignore
    want(failed.run.status === 'errored' && failed.run.error?.message === abort.message, "the run's own error was not kept") // prettier-ignore
    want(failed.store.rows.get(KEY)?.status === 'errored', 'a failed step was reopened')

    // Still `running` right after its own catch: asked again, then let go as alive.
    const slow = held()
    for (let i = 1; i < CFG.confirmTries; i++) slow.probe({ kind: 'alive', status: 'running' }, slow.run.confirmAt!) // prettier-ignore
    want(!!slow.run.heldEnd, 'gave up confirming too early')
    slow.probe({ kind: 'alive', status: 'running' }, slow.run.confirmAt!)
    want(!slow.run.heldEnd && slow.run.status === 'running', 'a run the platform calls running was ended') // prettier-ignore

    // A new run of the code after the held end: the run is going, the end is dropped without asking.
    const resumed = held()
    resumed.events([{ t: 'step-start', ...step, attempt: 1, at: 500, expectBy: 599 }], 510, { ...ID, codeAt: 490 }) // prettier-ignore
    want(!resumed.run.heldEnd && resumed.store.rows.get(KEY)?.status === 'running', 'a newer event did not cancel the held end') // prettier-ignore

    // The platform can't say: never settled on a guess. Lost after three tries, settled when it answers.
    const silent = held()
    for (let i = 1; i <= 3; i++) silent.probe({ kind: 'unread' }, silent.run.confirmAt!)
    want(silent.run.status === 'lost' && !!silent.run.heldEnd, `no answer: ${silent.run.status}`)
    silent.probe({ kind: 'ended', status: 'terminated' }, 90_000)
    want(silent.run.status === 'terminated', 'not settled once the platform answered')
  })

  // A run that is late and alive is asked about at 2, 4, 8... times the base gap, up to the longest gap.
  it('asks about a late, live run at doubling gaps up to the longest, and starts over when it moves', async () => {
    const cfg = { ...CFG, checkBaseMs: 1000, maxCheckEveryMs: 8000 }
    const t = tracker(cfg)
    t.events([{ t: 'step-start', ...step, attempt: 1, at: 0, expectBy: 1000 }], 0)
    const gaps: number[] = []
    let now = t.run.nextCheckAt!
    for (let i = 0; i < 5; i++) {
      t.probe({ kind: 'alive', status: 'running' }, now)
      gaps.push(t.run.nextCheckAt! - now)
      now = t.run.nextCheckAt!
    }
    want(gaps.join() === '2000,4000,8000,8000,8000', `check gaps ${gaps}`)
    // Progress resets it.
    t.events([{ t: 'step-end', ...step, attempt: 1, status: 'complete', at: now, expectBy: now + 1000 }], now) // prettier-ignore
    want(
      t.run.checks === 0 && t.run.nextCheckAt === now + 1000,
      'progress did not reset the backoff',
    )
  })

  // A long wait is checked every half retention, without backing off; a terminate during it is seen then.
  it('checks a long wait every half retention without backing off, and sees a terminate during it', async () => {
    const DAY = 86_400_000
    const cfg = { ...CFG, maxCheckEveryMs: 1.5 * DAY }
    const t = tracker(cfg)
    const nap = { name: 'nap', kind: 'sleep' as const, index: 0 }
    t.events([{ t: 'wait-start', ...nap, until: 30 * DAY, at: 0, expectBy: 30 * DAY + 30_000 }], 0)
    const checks: number[] = []
    for (let i = 0; i < 3; i++) {
      const now = t.run.nextCheckAt!
      checks.push(now / DAY)
      t.probe({ kind: 'alive', status: 'waiting' }, now)
    }
    want(checks.join() === '1.5,3,4.5', `a 30-day sleep was checked at days ${checks}`)
    want(t.run.expiresAt > 30 * DAY, 'the tracker would expire before the sleep ends')
    t.probe({ kind: 'ended', status: 'terminated' }, t.run.nextCheckAt!)
    want(t.run.status === 'terminated' && t.run.endedAt === 6 * DAY, 'a terminate during the sleep was not seen') // prettier-ignore
  })

  // Lost, then heard from again: the run is going. Over, then an event much later: the platform is asked, and a run it calls running is open again (a restart).
  it('takes a lost run that reports again as going, and asks the platform about an event long after an end', async () => {
    const t = tracker()
    t.events([{ t: 'step-start', ...step, attempt: 1, at: 0, expectBy: 100 }], 0)
    for (let i = 1; i <= 3; i++) t.probe({ kind: 'unread' }, 1000 * i)
    want(t.run.status === 'lost', `no answer three times: ${t.run.status}`)
    t.events([{ t: 'step-end', ...step, attempt: 1, status: 'complete', at: 5000, expectBy: 5100 }], 5001) // prettier-ignore
    want(t.run.status === 'running', 'a lost run that reported again is still lost')
    t.events([{ t: 'run-end', status: 'complete', at: 6000 }], 6001)
    t.events([{ t: 'step-start', ...step, attempt: 1, at: 60_000, expectBy: 60_100 }], 60_001)
    want(t.run.status === 'complete' && t.run.nextCheckAt === 60_001, 'an event after the end did not ask the platform') // prettier-ignore
    t.probe({ kind: 'ended', status: 'complete' }, 60_002)
    want(
      t.run.status === 'complete' && t.run.nextCheckAt === null,
      'a run that is over was reopened',
    )
    t.events([{ t: 'step-end', ...step, attempt: 1, status: 'complete', at: 70_000, expectBy: 70_100 }], 70_001) // prettier-ignore
    // One answer is not enough to take an end back: it may have been read before the end was recorded.
    t.probe({ kind: 'alive', status: 'running' }, 70_002)
    want(t.run.status === 'complete' && t.run.nextCheckAt === 70_002 + CFG.confirmDelayMs, 'one answer reopened a run that is over') // prettier-ignore
    t.probe({ kind: 'alive', status: 'running' }, 80_002)
    want(t.run.status === 'running' && t.run.endedAt === null, 'a restarted run was not reopened')
    // Its own first line after an end reopens it without asking; a start that was only late does not.
    t.events([{ t: 'run-end', status: 'complete', at: 90_000 }], 90_001)
    t.events([{ t: 'run-start', at: 89_000, expectBy: 89_100 }], 90_002)
    want(t.run.status === 'complete', 'a late start reopened a finished run')
    t.events([{ t: 'run-start', at: 90_500, expectBy: 90_600 }], 90_501)
    want(t.run.status === 'running' && t.run.endedAt === null, 'a start after the end did not reopen the run') // prettier-ignore
    t.events([{ t: 'run-end', status: 'complete', at: 91_000 }], 91_001)
    want(t.run.status === 'complete' && t.run.endedAt === 91_000, "a restarted run's own end was not taken") // prettier-ignore
  })

  // A run that is on time keeps its own word for where it is; one that is late takes the platform's.
  it("keeps a run's own word for where it is while it is on time, and the platform's once it is late", async () => {
    const t = tracker()
    const nap = { name: 'nap', kind: 'sleep' as const, index: 0 }
    t.events([{ t: 'wait-start', ...nap, until: 50_000, at: 0, expectBy: 50_100 }], 0)
    t.probe({ kind: 'alive', status: 'running' }, 10_000)
    want(t.run.status === 'waiting', `a sleeping run is shown as ${t.run.status} after a check`)
    t.probe({ kind: 'alive', status: 'running' }, 60_000)
    want(t.run.status === 'running', 'a late run kept its own word over the platform')
  })

  // An open run page has the tracker check every two seconds: each check told to the app was a delivery,
  // and a row written there, for nothing new.
  it.each([
    ['still going', { kind: 'alive', status: 'running' }, 'running'],
    ['still paused', { kind: 'paused' }, 'paused'],
  ] as const)(
    'tells the app a checked run is %s once a minute, however often it is checked',
    (_n, answer, status) => {
      const t = tracker()
      t.events([{ t: 'step-start', ...step, attempt: 1, at: 0, expectBy: 100 }], 0)
      t.probe(answer, 1_000)
      want(t.run.status === status, `the run is ${t.run.status}`)
      const told = t.run.rev
      for (let now = 3_000; now < 1_000 + CFG.stillSoEveryMs; now += 2_000) t.probe(answer, now)
      want(t.run.rev === told, `checks within the minute were told: ${t.run.rev - told} of them`)
      // The checks themselves are still counted: the run is not given up for lost.
      want(t.run.checkedAt === 59_000, `the last check is not kept: ${t.run.checkedAt}`)
      t.probe(answer, 1_000 + CFG.stillSoEveryMs)
      want(t.run.rev === told + 1 && t.run.runRev === t.run.rev, 'a minute on, it was not told')
      want(t.run.statusAt === 1_000 + CFG.stillSoEveryMs, 'the status was not dated to the check')
      want(t.run.nextSendAt !== null, 'nothing was set to be sent')
    },
  )

  // An answer the platform gave before the end landed says nothing about it.
  it('ignores an answer the platform gave before the end landed', async () => {
    const t = tracker()
    t.events([{ t: 'step-start', ...step, attempt: 1, at: 0, expectBy: 100 }], 0)
    t.events([{ t: 'run-end', status: 'complete', output: '"mine"', at: 500 }], 600)
    const before = JSON.stringify([t.run.status, t.run.rev, t.run.endedAt, t.run.endedBy, t.run.output]) // prettier-ignore
    t.probe({ kind: 'alive', status: 'running' }, 700, 550)
    t.probe({ kind: 'paused' }, 710, 550)
    const after = JSON.stringify([t.run.status, t.run.rev, t.run.endedAt, t.run.endedBy, t.run.output]) // prettier-ignore
    want(before === after, `an answer from before the end changed it: ${before} -> ${after}`)
  })

  // Paused on a later attempt, resumed: the platform counts attempts from 1 again, and the step completes.
  it("counts a step's attempts from 1 again after a pause on a later attempt", async () => {
    const abort = { name: 'Error', message: 'Aborting engine: User called pause' }
    const pausedOnAttempt2 = () => {
      const t = tracker()
      t.events(
        [
          { t: 'step-start', ...step, attempt: 1, at: 10, expectBy: 99 },
          { t: 'step-end', ...step, attempt: 1, status: 'retrying', error: { name: 'Error', message: 'first try' }, at: 20, expectBy: 99 }, // prettier-ignore
          { t: 'step-start', ...step, attempt: 2, at: 30, expectBy: 99 },
          { t: 'step-end', ...step, attempt: 2, status: 'errored', error: abort, at: 40, expectBy: 99 }, // prettier-ignore
          { t: 'run-end', status: 'errored', error: abort, at: 40 },
        ],
        100,
      )
      return t
    }
    const start: JournalEvent = { t: 'step-start', ...step, attempt: 1, at: 20_000, expectBy: 20_099 } // prettier-ignore
    const done: JournalEvent = { t: 'step-end', ...step, attempt: 1, status: 'complete', at: 20_010, expectBy: 20_099 } // prettier-ignore
    const asked = pausedOnAttempt2()
    asked.probe({ kind: 'paused' }, 10_100)
    asked.events([start, done, { t: 'run-end', status: 'complete', at: 20_020 }], 20_030)
    const a = asked.store.rows.get(KEY)
    want(a?.status === 'complete' && a.attempt === 1 && asked.delivery().steps.find((x) => x.key === KEY)?.status === 'complete', `paused on attempt 2 then resumed: ${a?.status}/${a?.attempt}`) // prettier-ignore
    // The same without the platform being asked first, and with the new end landing before its start.
    const unasked = pausedOnAttempt2()
    unasked.events([done], 20_020, { ...ID, codeAt: 19_990 })
    unasked.events([start], 20_021, { ...ID, codeAt: 19_990 })
    const u = unasked.store.rows.get(KEY)
    want(u?.status === 'complete' && u.attempt === 1 && !unasked.run.heldEnd, `resumed, end before start: ${u?.status}/${u?.attempt}`) // prettier-ignore
  })

  // A page that is open asks often. That must not hurry, or use up, the confirming of an errored end.
  it('does not let flushes from an open page hurry or use up the confirming of an errored end', async () => {
    const boom = { name: 'Error', message: 'the step failed' }
    const t = tracker({ ...CFG, minFlushGapMs: 0 })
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
        { t: 'run-end', status: 'errored', error: boom, at: 20 },
      ],
      100,
    )
    // Each flush asks at once, and "still running" this early is neither a try nor a reason to wait longer.
    for (let i = 1; i <= 20; i++) {
      t.nudge(100 + i * 100)
      want(t.run.nextCheckAt === 100 + i * 100, 'a flush did not ask the platform at once')
      t.probe({ kind: i % 2 ? 'alive' : 'unread', status: 'running' } as never, 100 + i * 100)
    }
    want(t.run.confirmAt === 100 + CFG.confirmDelayMs && t.run.heldEnd?.tries === 0 && t.run.status === 'running', `twenty flushes: confirm at ${t.run.confirmAt}, ${t.run.heldEnd?.tries} tries used, ${t.run.status}`) // prettier-ignore
    // A pause pressed and a flush right after: the platform's "paused" is taken at once, ahead of the confirm time.
    const pressed = tracker()
    pressed.events([{ t: 'run-end', status: 'errored', error: boom, at: 20 }], 100)
    pressed.nudge(150)
    pressed.probe({ kind: 'paused' }, 150)
    want(pressed.run.status === 'paused' && !pressed.run.heldEnd, `a flush after a pause shows ${pressed.run.status}`) // prettier-ignore
    t.probe({ kind: 'ended', status: 'errored', error: boom }, 100 + CFG.confirmDelayMs)
    const failed = t.delivery().steps.find((x) => x.key === KEY)
    want(t.run.status === 'errored' && t.run.endedBy === 'workflow' && failed?.status === 'errored' && failed.error?.message === boom.message, 'the step that failed lost its error') // prettier-ignore
  })

  // A run the platform still has is watched for as long as it has it.
  it('watches a run for as long as the platform still has it', async () => {
    const DAY = 86_400_000
    for (const answer of [{ kind: 'paused' }, { kind: 'alive', status: 'waiting' }] as const) {
      const t = tracker()
      t.events([{ t: 'step-start', ...step, attempt: 1, at: 0, expectBy: 100 }], 0)
      t.probe(answer, 29 * DAY)
      want(t.run.expiresAt === 29 * DAY + CFG.maxAgeMs, `a ${answer.kind} run's tracker expires at day ${t.run.expiresAt / DAY}`) // prettier-ignore
    }
  })

  // Two branches side by side: one fails for good and ends the run while the other is still in its step. The
  // other's end, landing after, is of the same run of the code: it does not make the failure a pause.
  it("keeps a held end, and the step that failed, when another branch's step ends after it", () => {
    const t = tracker()
    const id = { ...ID, codeAt: 5 }
    const failure = { name: 'Error', message: 'branch b failed' }
    const a = { name: 'a', kind: 'do' as const, index: 0 }
    const b = { name: 'b', kind: 'do' as const, index: 0 }
    t.events(
      [
        { t: 'run-start', at: 5, expectBy: 99 },
        { t: 'step-start', ...a, attempt: 1, at: 10, expectBy: 9000 },
        { t: 'step-start', ...b, attempt: 1, at: 10, expectBy: 9000 },
        {
          t: 'step-end',
          ...b,
          attempt: 1,
          status: 'errored',
          error: failure,
          at: 20,
          expectBy: 99,
        },
        { t: 'run-end', status: 'errored', error: failure, at: 21 },
      ],
      30,
      id,
    )
    t.events([{ t: 'step-end', ...a, attempt: 1, status: 'complete', at: 400, expectBy: 499 }], 401, id) // prettier-ignore
    expect(t.run.heldEnd?.at).toBe(21)
    expect(t.store.rows.get('do:0:b')).toMatchObject({ status: 'errored', attempt: 1 })
    expect(t.run.pausedAt).toBe(0)
    t.probe(
      { kind: 'ended', status: 'errored', error: { name: 'Error', message: 'short' } },
      10_030,
    )
    expect(t.run).toMatchObject({
      status: 'errored',
      endedBy: 'workflow',
      endedAt: 21,
      error: failure,
    })
  })

  it('takes an answer of no shape it knows as no answer', () => {
    const t = tracker()
    t.events([{ t: 'step-start', ...step, attempt: 1, at: 0, expectBy: 100 }], 0)
    const rev = t.run.rev
    for (const odd of [
      { kind: 'ended', status: 'done' },
      { kind: 'alive', status: 'sleeping' },
      { kind: 'who knows' },
      null,
    ])
      // prettier-ignore
      t.probe(odd as never, 1000)
    expect(t.run.status).toBe('lost')
    expect(t.run.probeFailures).toBe(4)
    expect(t.run.rev).toBe(rev + 1)
  })

  it("cuts the platform's own output and error to what is kept", () => {
    const t = tracker()
    t.events([{ t: 'step-start', ...step, attempt: 1, at: 500, expectBy: 600 }], 500)
    t.probe({ kind: 'ended', status: 'errored', output: 'x'.repeat(200_000), error: { name: 7, message: 'm'.repeat(20_000) } as never }, 1000) // prettier-ignore
    expect(t.run.output).toHaveLength(64 * 1024)
    expect(t.run.error).toEqual({ name: 'Error', message: 'm'.repeat(8192) })
    expect(checkDelivery(JSON.parse(JSON.stringify(t.delivery())), 1000)).not.toBeNull()
  })
})
