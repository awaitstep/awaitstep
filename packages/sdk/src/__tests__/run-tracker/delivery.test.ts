import { describe, expect, it } from 'vitest'
import {
  applyAck,
  applyEvents,
  applySendFailure,
  checkDelivery,
  isSafeText,
  nextAlarm,
  sendDue,
  TRACKER_DEFAULTS,
  trackerName,
  type JournalEvent,
  type RunDelivery,
} from '../../index.js'
import { bytes, CFG, ID, memory, step, tracker, want } from '../fixtures/tracker.js'

describe('deliveries', () => {
  it('sends what does not fit in parts, each output once, and names the missing with the last', () => {
    // Outputs as large as the tracker keeps them: a longer one is cut at its door.
    const cfg = { ...CFG, maxDeliveryBytes: 150_000, clearOutputOver: 4096 }
    const t = tracker(cfg)
    const big = 'x'.repeat(60_000)
    t.events(
      Array.from({ length: 5 }, (_, i): JournalEvent => ({ t: 'step-end', name: `s${i}`, kind: 'do', index: 0, attempt: 1, status: 'complete', output: big, at: 10 + i, expectBy: 99 })), // prettier-ignore
      100,
    )
    t.events(
      [{ t: 'run-end', status: 'complete', at: 50, output: '"done"', stepKeys: ['do:0:s0', 'do:0:gone'] }], // prettier-ignore
      100,
    )
    const parts: RunDelivery[] = []
    for (let i = 0; i < 6 && t.run.rev > t.run.ackedRev; i++) {
      const d = t.delivery()
      parts.push(d)
      t.ack(d.rev, 200 + i, d)
    }
    const shape = parts.map((d) => `${d.steps.length}${d.more ? '+' : ''}`)
    want(shape.join() === '2+,2+,1', `parts of ${shape} steps`)
    want(parts[2]!.missingSteps.join() === 'do:0:gone' && !parts[0]!.missingSteps.length, 'the missing list is not with the last part') // prettier-ignore
    const outputs = parts.flatMap((d) => d.steps).filter((x) => x.output !== null)
    want(new Set(outputs.map((x) => x.key)).size === 5 && outputs.length === 5 && outputs.every((x) => x.output?.length === 60_000), 'an output was lost between parts, or sent twice') // prettier-ignore
    want(
      [...t.store.rows.values()].every((x) => x.output === null),
      'acked outputs were kept',
    )
    want(t.run.expiresAt === 202 + cfg.ttlMs, 'the tracker does not expire after the acked end')
    const withOutput = parts.filter((d) => d.output !== null)
    want(withOutput.length === 1 && withOutput[0]!.output === '"done"', "the run's output did not travel exactly once") // prettier-ignore
    want(
      parts.every((d) => bytes(d) <= cfg.maxDeliveryBytes),
      `parts of ${parts.map(bytes)} bytes`,
    )
    // A late event for a step whose output the app already has: the step goes again without it, and a null
    // output tells the app to keep what it has.
    t.events([{ t: 'step-start', name: 's0', kind: 'do', index: 0, attempt: 1, at: 5, expectBy: 99 }], 300) // prettier-ignore
    const late = t.delivery()
    want(late.steps.length === 1 && late.steps[0]!.key === 'do:0:s0' && late.steps[0]!.startedAt === 5 && late.steps[0]!.output === null, `a late event's delivery: ${JSON.stringify(late.steps).slice(0, 200)}`) // prettier-ignore
    t.ack(late.rev, 310, late)
    // The step the end listed as missing reports after all: the next delivery names none.
    t.events([{ t: 'step-end', name: 'gone', kind: 'do', index: 0, attempt: 1, status: 'complete', at: 45, expectBy: 99 }], 320) // prettier-ignore
    const last = t.delivery()
    want(last.missingSteps.length === 0 && last.steps.some((x) => x.key === 'do:0:gone') && last.stepCount === 6, `after the missing step reported: ${last.missingSteps}, ${last.stepCount} steps`) // prettier-ignore
  })

  // Sends that fail: gaps double to a minute and stay there through an outage, then double on to the cap; a
  // 429 waits as long as it was told.
  it('backs off failed sends: a minute apart through an outage, then doubling; a 429 for as long as told', async () => {
    const cfg = { ...CFG, sendDelayMs: 5000, outageSendDelayMs: 60_000, outageSendTries: 30, maxSendDelayMs: 3_600_000 } // prettier-ignore
    const t = tracker(cfg)
    t.events([{ t: 'step-start', ...step, attempt: 1, at: 0, expectBy: 100 }], 0)
    const gaps: number[] = []
    for (let i = 0; i < 40; i++) {
      t.fail({}, 0)
      gaps.push(t.run.nextSendAt! / 1000)
    }
    want(
      gaps.slice(0, 6).join() === '5,10,20,40,60,60',
      `first send retry gaps ${gaps.slice(0, 6)}`,
    )
    // An app down for 20 minutes (on a real account its return went unheard for 9): every gap of the first
    // half hour is short, so with the spread a run is at most two minutes behind.
    want(
      gaps.slice(0, 30).every((g) => g <= 60),
      `gaps of an outage ${gaps.slice(0, 30)}`,
    )
    want(
      gaps.slice(0, 30).reduce((a, b) => a + b) >= 27 * 60,
      'the short gaps cover under 27 minutes',
    )
    want(
      gaps.slice(30, 37).join() === '120,240,480,960,1920,3600,3600',
      `later gaps ${gaps.slice(30, 37)}`,
    )
    want(gaps.at(-1) === 3600, `the longest gap ${gaps.at(-1)}`)
    t.fail({ retryAfterMs: 7000 }, 0)
    want(t.run.nextSendAt === 7000, 'Retry-After not kept')
    t.fail({ refused: true }, 0)
    want(
      t.run.nextSendAt === 3_600_000,
      'a refusal after 41 failures is retried sooner than the longest gap',
    )
    // An urgent change does not jump the backoff.
    t.events([{ t: 'run-end', status: 'complete', at: 10 }], 20)
    want(t.run.nextSendAt === 3_600_000, 'an end jumped the backoff')
    t.ack(t.run.rev, 3_600_001)
    want(t.run.sendFailures === 0 && t.run.nextSendAt === null, 'an ack did not clear the backoff')
  })

  // On a real account a run busy across a redeploy kept the token of the deploy before: refused, its tracker
  // waited an hour, though a minute idle is enough for it to come back with the live deploy's token.
  it('tries a refused send again in a minute or two, not sooner, and backs off as after any failure', async () => {
    const t = tracker()
    t.events([{ t: 'step-start', ...step, attempt: 1, at: 0, expectBy: 100 }], 0)
    const gaps: number[] = []
    for (let i = 0; i < 34; i++) {
      t.fail({ refused: true }, 0)
      gaps.push(t.run.nextSendAt! / 1000)
    }
    want(
      gaps.slice(0, 30).every((g) => g === 60),
      `the first gaps after a refusal ${gaps.slice(0, 6)}`,
    )
    want(
      gaps.slice(30).join() === '120,240,480,960',
      `later gaps after a refusal ${gaps.slice(30)}`,
    )
    // With its spread a gap is at most twice that, and a flush does not jump it.
    const u = tracker({ ...CFG, jitter: 0.2 })
    u.events([{ t: 'step-start', ...step, attempt: 1, at: 0, expectBy: 100 }], 0)
    applySendFailure(u.run, { refused: true }, 0, CFG, () => 0.999)
    want(
      u.run.sendAfter > 119_000 && u.run.sendAfter <= 120_000,
      `the longest first gap ${u.run.sendAfter}`,
    )
    want(
      !sendDue(u.run, 60_000) && sendDue(u.run, 120_000),
      'a refused send was due before its gap',
    )
  })

  // Pace: the first word goes at once; steps of a run in progress go at most once a pace; the end at once.
  // An app that is up and says no for a day will not say yes: the workflow or its account is gone, or its
  // token was signed with a secret the app no longer has. Such a run was tried about 500 times over 30 days.
  it('gives up a run the app has refused for a day, but not one it took a delivery of meanwhile', () => {
    const DAY = TRACKER_DEFAULTS.maxRefusedMs
    const t = tracker()
    t.events([{ t: 'step-start', ...step, attempt: 1, at: 0, expectBy: 100 }], 0)
    t.fail({ refused: true }, 1_000)
    t.fail({ refused: true }, DAY + 999)
    want(t.run.expiresAt > DAY + 999 && t.run.nextSendAt !== null, 'given up within the day')
    // No answer is an app that may be down, not one that said no.
    t.fail({}, 2 * DAY)
    want(
      t.run.expiresAt > 2 * DAY && t.run.nextSendAt !== null,
      'given up for a send left unanswered',
    )
    t.fail({ refused: true }, 2 * DAY)
    want(t.run.expiresAt === 2 * DAY, `refused for two days and kept until ${t.run.expiresAt}`)
    want(!sendDue(t.run, 3 * DAY), 'a run given up is still sent')

    const u = tracker()
    u.events([{ t: 'step-start', ...step, attempt: 1, at: 0, expectBy: 100 }], 0)
    u.fail({ refused: true }, 1_000)
    const taken = u.delivery()
    u.ack(taken.rev, 2_000, taken)
    u.events([{ t: 'step-end', ...step, attempt: 1, status: 'complete', output: '1', at: 5, expectBy: 100 }], 3_000) // prettier-ignore
    u.fail({ refused: true }, DAY + 1_000)
    want(u.run.expiresAt > DAY + 1_000, 'the day did not start again after a delivery was taken')
  })

  it('sends the first word at once, a step of a run in progress once a pace, the end at once', async () => {
    const t = tracker()
    t.events([{ t: 'step-start', ...step, attempt: 1, at: 0, expectBy: 100 }], 0)
    want(t.run.nextSendAt === 0, 'the first event is not sent at once')
    t.ack(t.delivery().rev, 5)
    t.events([{ t: 'step-end', ...step, attempt: 1, status: 'complete', at: 10, expectBy: 100 }], 10) // prettier-ignore
    want(t.run.nextSendAt === 5 + CFG.paceMs, `a step is sent after ${t.run.nextSendAt} ms`)
    t.events([{ t: 'run-end', status: 'complete', at: 20 }], 20)
    want(t.run.nextSendAt === 20, 'the end waits for the pace')
  })

  // The pace has a spread. Rolled again for every event, a send's time crept sooner, and the tracker set its alarm again each time (a row written on Cloudflare: three in ten slow steps, seen in a count of its writes).
  it('keeps the time of a send already asked for, whatever a later event would have rolled', () => {
    const cfg = { ...TRACKER_DEFAULTS, jitter: 0.5 }
    const store = memory()
    const rolls = [1, 0, 0]
    const rand = () => rolls.shift() ?? 0
    const first: JournalEvent = { t: 'step-start', ...step, attempt: 1, at: 0, expectBy: 100 }
    let run = applyEvents(undefined, store, ID, [first], 0, cfg, rand)!
    const events = (list: JournalEvent[], now: number) =>
      applyEvents(run, store, ID, list, now, cfg, rand)!
    applyAck(run, store, run.rev, { rev: run.rev, runRev: run.runRev }, 5, cfg, rand)
    run = events(
      [{ t: 'step-end', ...step, attempt: 1, status: 'complete', at: 10, expectBy: 100 }],
      10,
    )
    const asked = run.nextSendAt
    expect(asked).toBe(5 + cfg.paceMs * 1.5)
    run = events([{ t: 'step-start', ...step, index: 1, attempt: 1, at: 20, expectBy: 100 }], 20)
    expect(run.nextSendAt).toBe(asked)
    run = events([{ t: 'step-end', ...step, index: 1, attempt: 1, status: 'complete', at: 25, expectBy: 100 }], 25) // prettier-ignore
    expect(run.nextSendAt).toBe(asked)
    // The end still goes at once.
    run = events([{ t: 'run-end', status: 'complete', at: 30 }], 30)
    expect(run.nextSendAt).toBe(30)
  })

  it("measures a delivery in the bytes that are sent, the run's own output included", () => {
    const cfg = { ...CFG, maxDeliveryBytes: 96 * 1024 }
    const t = tracker(cfg)
    const end = (name: string, output: string, at: number): JournalEvent => ({ t: 'step-end', name, kind: 'do', index: 0, attempt: 1, status: 'complete', output, at, expectBy: 99 }) // prettier-ignore
    // Quotes double in JSON; these letters are two bytes each; the last is larger than any delivery.
    t.events([end('quoted', '"'.repeat(30_000), 10), end('wide', 'é'.repeat(20_000), 11), end('huge', 'x'.repeat(200_000), 12)], 100) // prettier-ignore
    t.events([{ t: 'run-end', status: 'complete', output: '"'.repeat(40_000), at: 50 }], 100)
    const parts: RunDelivery[] = []
    for (let i = 0; i < 8 && t.run.rev > t.run.ackedRev; i++) {
      const d = t.delivery()
      parts.push(d)
      t.ack(d.rev, 200 + i, d)
    }
    const sizes = parts.map(bytes)
    const sent = (key: string) =>
      parts.flatMap((d) => d.steps).find((x) => x.key === key && x.output !== null)?.output?.length ?? 0 // prettier-ignore
    want(t.run.rev === t.run.ackedRev, 'the run was never fully delivered')
    want(sizes.every((n) => n <= cfg.maxDeliveryBytes), `deliveries of ${sizes} bytes, limit ${cfg.maxDeliveryBytes}`) // prettier-ignore
    const output = parts.find((d) => d.output !== null)?.output?.length
    want(output === 40_000, `the run's output was sent as ${output} characters`)
    want(sent('do:0:quoted') === 30_000 && sent('do:0:wide') === 20_000, 'a step output that fits was cut') // prettier-ignore
    // The tracker keeps 64 KiB of an output; a delivery of 96 KiB with the run's own fields in it has less room.
    const huge = sent('do:0:huge')
    want(huge > 50_000 && huge <= 64 * 1024, `an output larger than any delivery was sent as ${huge} characters`) // prettier-ignore
  })

  it("sends a late event that moves the run's start", () => {
    const t = tracker()
    t.events([{ t: 'step-start', name: 's2', kind: 'do', index: 0, attempt: 1, at: 50, expectBy: 99 }], 100) // prettier-ignore
    const first = t.delivery()
    t.ack(first.rev, 101, first)
    t.events([{ t: 'step-start', ...step, attempt: 1, at: 10, expectBy: 99 }], 102)
    const next = t.delivery()
    want(next.startedAt === 10 && next.runRev > first.runRev, `the next delivery has the run starting at ${next.startedAt}, as revision ${next.runRev} after ${first.runRev}`) // prettier-ignore
  })

  // An ack covers what was sent, whatever number the app answers with.
  it('lets an ack cover only what was sent, whatever number the app answers with', async () => {
    const t = tracker()
    t.events([{ t: 'step-start', ...step, attempt: 1, at: 0, expectBy: 100 }], 0)
    const sent = t.delivery()
    t.events([{ t: 'step-end', ...step, attempt: 1, status: 'complete', output: '"x"', at: 10, expectBy: 100 }], 10) // prettier-ignore
    t.ack(999, 20, sent)
    want(t.run.ackedRev === sent.rev && t.delivery().steps[0]?.status === 'complete', 'an ack covered a change made while the delivery was on its way') // prettier-ignore
  })

  // Flush calls closer together than the floor are one flush; a Retry-After never parks a run past our longest wait.
  it('takes flushes closer together than the floor as one, and caps a Retry-After at its own longest wait', async () => {
    const t = tracker()
    t.events([{ t: 'step-start', ...step, attempt: 1, at: 0, expectBy: 100 }], 0)
    const acted = [5000, 5100, 5900, 6000].map((now) => t.nudge(now))
    want(acted.join() === 'true,false,false,true', `flushes acted on: ${acted}`) // prettier-ignore
    t.fail({ retryAfterMs: 86_400_000 * 365 }, 0)
    want(t.run.nextSendAt === CFG.maxSendDelayMs, `a year-long Retry-After waits ${t.run.nextSendAt} ms`) // prettier-ignore
  })
  it('names two runs differently whatever characters their parts hold', () => {
    const a = trackerName({ tenant: 'a\nb', workflow: 'c', runId: 'r' })
    const b = trackerName({ tenant: 'a', workflow: 'b\nc', runId: 'r' })
    want(a !== b, 'two runs share a tracker name')
  })

  // A `Retry-After` that is a date, read as a number, is no number. Kept, it left the run with no time to send
  // at and no alarm that could come.
  it.each([Number.NaN, Number.POSITIVE_INFINITY, -5, '120' as never])(
    'takes a wait of %s as no wait named',
    (retryAfterMs) => {
      const t = tracker()
      t.events([{ t: 'run-start', at: 1000, expectBy: 2000 }], 1000)
      t.fail({ retryAfterMs }, 1000)
      expect(t.run.sendAfter).toBe(1000 + CFG.sendDelayMs)
      expect(t.run.nextSendAt).toBe(1000 + CFG.sendDelayMs)
      expect(nextAlarm(t.run)).toBe(2000)
      expect(sendDue(t.run, 1000 + CFG.sendDelayMs)).toBe(true)
    },
  )

  it('sets an alarm that can come whatever time the run holds', () => {
    const t = tracker()
    t.events([{ t: 'run-start', at: 1000, expectBy: 2000 }], 1000)
    t.run.nextSendAt = Number.NaN
    expect(nextAlarm(t.run)).toBe(2000)
    Object.assign(t.run, { expiresAt: Number.NaN, nextCheckAt: null })
    expect(nextAlarm(t.run)).toBe(0)
  })

  it('names no more missing steps than the app takes, however many the end lists', () => {
    const t = tracker()
    const stepKeys = Array.from({ length: 60_000 }, (_, i) => `do:${i}:s`)
    t.events([{ t: 'run-start', at: 1000, expectBy: 2000 }, { t: 'run-end', status: 'complete', at: 1010, stepKeys: [...stepKeys, ...stepKeys] }], 1011) // prettier-ignore
    expect(t.run.stepKeys).toHaveLength(20_000)
    const d = JSON.parse(JSON.stringify(t.delivery())) as RunDelivery
    expect(d.missingSteps.length).toBeLessThanOrEqual(20_000)
    expect(checkDelivery(d, 1011)).not.toBeNull()
    // Long keys: no more of them than the journal itself would list.
    const long = tracker()
    long.events([{ t: 'run-end', status: 'complete', at: 1010, stepKeys: Array.from({ length: 5000 }, (_, i) => `do:${i}:${'n'.repeat(500)}`) }], 1011) // prettier-ignore
    expect(long.run.stepKeys!.join('').length).toBeLessThanOrEqual(256 * 1024)
  })

  it('cuts an output to fit without leaving half a character pair', () => {
    const t = tracker({ ...CFG, maxDeliveryBytes: 2000 })
    t.events([{ t: 'run-start', at: 1000, expectBy: 2000 }, { t: 'run-end', status: 'complete', at: 1010, output: 'x' + '😀'.repeat(3000) }], 1011) // prettier-ignore
    const d = JSON.parse(JSON.stringify(t.delivery())) as RunDelivery
    expect(d.output!.length).toBeGreaterThan(100)
    expect(isSafeText(d.output!)).toBe(true)
    expect(checkDelivery(d, 1011)).not.toBeNull()
  })

  it.each([Number.NaN, undefined, 'all of it', null])(
    'takes an ack of %s as no ack of anything',
    (rev) => {
      const t = tracker()
      t.events([{ t: 'run-start', at: 1000, expectBy: 2000 }], 1000)
      const sent = t.delivery()
      t.ack(rev as never, 1500, sent)
      expect(t.run.ackedRev).toBe(0)
      expect(t.run.ackedRunRev).toBe(0)
      t.nudge(5000)
      expect(sendDue(t.run, 5000)).toBe(true)
    },
  )
})
