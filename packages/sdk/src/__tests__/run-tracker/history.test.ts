import { describe, expect, it } from 'vitest'
import { alarmToSet, MAX_RUN_STEPS } from '../../index.js'
import {
  ERRORED_NO_ERROR,
  LATER_ATTEMPT,
  RETRIED,
  RETRIED_FIRST_PART,
  RETRIED_REST,
  TERMINATED_MID_STEP,
} from '../fixtures/platform-records.js'
import { KEY, step, tracker, want } from '../fixtures/tracker.js'

describe("the platform's record", () => {
  // A run whose journal lost half its events and its end: the platform says it is over, and its record fills in the steps that never reported and the time it really ended. What the journal did say is kept.
  it("fills the steps a lost journal never reported from the platform's record, once per end", async () => {
    const t = tracker()
    t.events([{ t: 'run-start', at: 1796408430400, expectBy: 1796408430500 }], 1796408430401)
    t.events([{ t: 'step-end', ...step, name: 'step-1', attempt: 2, status: 'complete', output: '"the journal\'s own"', at: 1796408430488, expectBy: 1796408430600 }], 1796408430489) // prettier-ignore
    const asked = 1796408500000
    t.probe({ kind: 'ended', status: 'complete', output: '{"steps":2}' }, asked)
    want(
      t.run.endedAt === asked && t.wantsHistory(),
      'an end the platform told of wants its record read',
    )
    t.history(RETRIED, asked + 1)
    const d = t.delivery()
    const by = Object.fromEntries(d.steps.map((x) => [x.key, x]))
    want(
      d.endedAt === 1796408430625,
      `the run ended at ${d.endedAt}, want the platform's 1796408430625`,
    )
    want(by['do:0:step-2']?.status === 'complete' && by['do:0:step-2'].attempt === 2 && by['do:0:step-2'].output === '{"i":2}', `a step that never reported: ${JSON.stringify(by['do:0:step-2'])}`) // prettier-ignore
    want(
      by['do:0:step-1']?.output === '"the journal\'s own"',
      'the record overwrote a step the journal had as over',
    )
    want(d.stepCount === 2 && d.missingSteps.length === 0 && !d.steps.some((x) => x.status === 'unknown'), 'gaps left after the record was read') // prettier-ignore
    want(!t.wantsHistory(), 'the record is read once for an end')
    // Read again all the same (a retry of the same alarm): nothing changes.
    const rev = t.run.rev
    t.history(RETRIED, asked + 2)
    want(t.run.rev === rev, 'the same record read twice changed the run')
    // A restart is a new end to come: its record is wanted again.
    t.events([{ t: 'run-start', at: asked + 10_000, expectBy: asked + 10_100 }], asked + 10_001)
    t.probe({ kind: 'ended', status: 'terminated' }, asked + 200_000)
    want(t.wantsHistory(), 'a restarted run that the platform ended does not want its record read')
  })

  // A run terminated mid-step: the record gives the real time; the step it was in has no end there either.
  it('takes the real end time of a run terminated mid-step, and leaves its open step unknown', async () => {
    const t = tracker()
    t.events([{ t: 'step-start', ...step, name: 'step-1', attempt: 1, at: 1796408662100, expectBy: 1796409262100 }], 1796408662101) // prettier-ignore
    t.probe({ kind: 'ended', status: 'terminated' }, 1796408676000)
    t.history(TERMINATED_MID_STEP, 1796408676001)
    const d = t.delivery()
    want(d.status === 'terminated' && d.endedAt === 1796408664154 && d.steps[0]?.status === 'unknown', `terminated mid-step: ${d.status} ${d.endedAt} ${d.steps[0]?.status}`) // prettier-ignore
  })

  // A record too long for one reading comes in parts: each adds what it has, the reading goes on until the last, and a reading that gets nowhere is given up on after three tries (found on a real account: 600 steps took longer to read than one reading is allowed).
  it('reads a long record in parts, and gives up a reading that gets nowhere after three tries', async () => {
    const t = tracker()
    t.events([{ t: 'run-start', at: 1796408430400, expectBy: 1796408430500 }], 1796408430401)
    const asked = 1796408500000
    t.probe({ kind: 'ended', status: 'complete' }, asked)
    // The first part stops inside step 2: its attempt has begun, its end is in the part after.
    t.history(RETRIED_FIRST_PART, asked + 1, { cursor: 11, done: false })
    const part = Object.fromEntries(t.delivery().steps.map((x) => [x.key, x.status]))
    want(part['do:0:step-1'] === 'complete' && part['do:0:step-2'] === 'unknown' && t.wantsHistory() && t.run.endedAt === asked, `after the first part: ${JSON.stringify(part)}, more wanted ${t.wantsHistory()}`) // prettier-ignore
    t.history(RETRIED_REST, asked + 2)
    const all = Object.fromEntries(t.delivery().steps.map((x) => [x.key, x]))
    want(all['do:0:step-2']?.status === 'complete' && all['do:0:step-2'].attempt === 2 && all['do:0:step-2'].startedAt === 1796408430497, `a step whose record came in two parts: ${JSON.stringify(all['do:0:step-2'])}`) // prettier-ignore
    want(
      !t.wantsHistory() && t.run.endedAt === 1796408430625,
      'the last part did not end the reading',
    )
    const stuck = tracker()
    stuck.events([{ t: 'run-start', at: 10, expectBy: 99 }], 11)
    stuck.probe({ kind: 'ended', status: 'terminated' }, 5000)
    for (let i = 0; i < 3; i++) {
      want(stuck.wantsHistory(), `a reading that got nowhere was given up on after ${i} tries`)
      stuck.history({ steps: [], endedAt: null }, 5001 + i, { cursor: 0, done: false })
    }
    want(!stuck.wantsHistory(), 'a reading that gets nowhere goes on for ever')
  })

  // Restarted while its record was being read: the reading is dropped, and the next end's record is still read.
  it("drops a record read across a restart, and reads the next end's", async () => {
    const t = tracker()
    t.events([{ t: 'step-start', ...step, attempt: 1, at: 10, expectBy: 99 }], 11)
    t.probe({ kind: 'ended', status: 'terminated' }, 5000)
    want(t.startHistory(), 'the first reading of an end was not begun')
    t.events([{ t: 'run-start', at: 9000, expectBy: 9100 }], 9001)
    t.history(TERMINATED_MID_STEP, 9002, undefined, true)
    want(t.run.status === 'running' && !t.run.history, `a record read across a restart left ${JSON.stringify(t.run.history)}`) // prettier-ignore
    t.probe({ kind: 'ended', status: 'terminated' }, 200_000)
    want(t.wantsHistory(), 'the end after a restart does not want its record read')
  })

  // The record as it is after a restart is the next life's. Read for the end before it, it adds nothing: its steps began after that end. And an end can't be later than when it was learned of.
  it("adds nothing from a later life's record, and never moves an end later than it was learned of", async () => {
    const t = tracker()
    t.events([{ t: 'step-start', ...step, name: 'step-1', attempt: 1, at: 1796408420000, expectBy: 1796408420099 }], 1796408420001) // prettier-ignore
    t.events([{ t: 'run-end', status: 'complete', at: 1796408420100, stepKeys: ['do:0:step-1', 'do:0:step-2'] }], 1796408420101) // prettier-ignore
    const rev = t.run.rev
    t.history(RETRIED, 1796408431000)
    want(t.run.rev === rev && t.store.rows.get('do:0:step-1')?.status === 'running', 'a later life filled in the steps of the one before') // prettier-ignore
    const early = tracker()
    early.events([{ t: 'run-start', at: 10, expectBy: 99 }], 11)
    early.probe({ kind: 'ended', status: 'complete' }, 1796408430000)
    early.history(RETRIED, 1796408430001)
    want(early.run.endedAt === 1796408430000, `an end learned of at 1796408430000 was moved to ${early.run.endedAt}`) // prettier-ignore
  })

  // A step the tracker has as retrying, with its error: a part of the record that only says it is on a later attempt moves the attempt and keeps the error; one that ends it without an error of its own keeps it too.
  it("keeps a step's error and takes its later attempt from a record that has no error of its own", async () => {
    const t = tracker()
    const failed = { name: 'Error', message: 'attempt 1 failed' }
    t.events([{ t: 'step-end', ...step, name: 'step-1', attempt: 1, status: 'retrying', error: failed, at: 1796408430460, expectBy: 1796408430999 }], 1796408430461) // prettier-ignore
    const asked = 1796408500000
    t.probe({ kind: 'ended', status: 'terminated' }, asked)
    t.history(LATER_ATTEMPT, asked + 1, { cursor: 7, done: false })
    const open = t.store.rows.get('do:0:step-1')
    want(open?.attempt === 2 && open.ended_at === null, `a known step on a later attempt in the record: ${JSON.stringify(open)}`) // prettier-ignore
    t.history(ERRORED_NO_ERROR, asked + 2)
    const over = t.store.rows.get('do:0:step-1')
    want(over?.status === 'errored' && over.error === JSON.stringify(failed), `an error given before the record ended the step: ${JSON.stringify(over)}`) // prettier-ignore
  })

  // A reading the object does not come back from (it ran out of memory in it) is counted all the same: after three the record is given up and the end goes without it. And an alarm long overdue is set again; one that died with the object used to be waited for for ever.
  it('gives up a reading that never comes back after three, and sets a long overdue alarm again', async () => {
    const t = tracker()
    t.events([{ t: 'step-start', ...step, attempt: 1, at: 10, expectBy: 99 }], 11)
    t.probe({ kind: 'ended', status: 'terminated' }, 5000)
    for (let i = 0; i < 3; i++)
      want(
        t.wantsHistory() && t.startHistory(),
        `a reading that never came back was given up after ${i}`,
      )
    want(!t.startHistory() && !t.wantsHistory(), 'a reading that never comes back is made for ever')
    want(t.delivery().status === 'terminated', 'the end does not go without its record')
    t.run.alarmAt = 5000
    want(alarmToSet(t.run, 6000) === null, 'an alarm that is set and only just due was set again')
    want(alarmToSet(t.run, 100_000) !== null, 'an alarm 95 s overdue is still waited for')
  })

  // Where the platform keeps no record (celld), or the run's own end was complete, nothing is read or changed.
  it('reads and changes nothing where the platform keeps no record or the run reported all of itself', async () => {
    const t = tracker()
    t.events([{ t: 'step-start', ...step, attempt: 1, at: 10, expectBy: 99 }], 11)
    t.probe({ kind: 'ended', status: 'terminated' }, 5000)
    const rev = t.run.rev
    t.history(null, 5001)
    want(
      t.run.rev === rev && !t.wantsHistory() && t.run.endedAt === 5000,
      'no record to read changed the run',
    )
    const whole = tracker()
    whole.events([{ t: 'step-start', ...step, attempt: 1, at: 10, expectBy: 99 }], 11)
    whole.events(
      [{ t: 'step-end', ...step, attempt: 1, status: 'complete', at: 20, expectBy: 99 }],
      21,
    )
    whole.events([{ t: 'run-end', status: 'complete', at: 30, stepKeys: [KEY] }], 31)
    want(!whole.wantsHistory(), 'a run that reported all of itself wants its record read')
  })

  // Taken as done by one line and as not done by the next, such a part was read again at once, without end.
  it('reads no part again for a "done" that is not a yes or a no', () => {
    const t = tracker()
    t.events([{ t: 'step-start', ...step, attempt: 1, at: 10, expectBy: 99 }], 11)
    t.probe({ kind: 'ended', status: 'terminated' }, 1000)
    for (let i = 0; i < 6; i++) t.history({ steps: [], endedAt: null }, 2000 + i, { cursor: 0, done: 'yes' as never }) // prettier-ignore
    expect(t.run.history?.done).toBe(true)
  })

  it('adds no step past what a tracker keeps for one run', () => {
    const t = tracker()
    t.events([{ t: 'step-start', ...step, attempt: 1, at: 10, expectBy: 99 }], 11)
    t.probe({ kind: 'ended', status: 'terminated' }, 1000)
    t.run.stepCount = MAX_RUN_STEPS
    const base = { kind: 'do' as const, idx: 0, status: 'complete' as const, attempt: 1, output: null, error: null, startedAt: 20, endedAt: 30, waitUntil: null } // prettier-ignore
    t.history({ steps: [{ ...base, key: 'do:0:new', name: 'new' }, { ...base, key: KEY, name: 's' }], endedAt: 900 }, 2000) // prettier-ignore
    expect(t.store.rows.has('do:0:new')).toBe(false)
    expect(t.store.rows.get(KEY)?.status).toBe('complete')
    expect(t.run.stepCount).toBe(MAX_RUN_STEPS)
  })
})
