import { describe, expect, it } from 'vitest'
import {
  checkDelivery,
  errorInfo,
  journaledHost,
  valueText,
  type JournalEvent,
  type RunDelivery,
  type WorkflowHost,
} from '../../index.js'
import { capture, held, ID, passthrough, tracker, want, step } from '../fixtures/tracker.js'

describe('cleanEvent', () => {
  // Whatever a workflow gives the journal, or the platform's record holds, the delivery passes the app's check: a row the app refuses is refused with everything after it, for good.
  it("makes a delivery the app's check takes out of whatever a workflow or a broken journal sends", async () => {
    const now = Date.now()
    const id = { ...ID, createdAt: now - 10_000 }
    const { journal, groups } = capture(id)
    const slow: WorkflowHost = {
      ...passthrough,
      sleep: () => new Promise((r) => setTimeout(r, 80)),
    }
    const host = journaledHost(slow, journal)
    const long = 'n'.repeat(600)
    await host.do(`${long}a`, {}, async () => 1)
    await host.do(`${long}b`, {}, async () => 2)
    await host.do('', {}, async () => 3)
    await host.sleep('nap', 1500.5)
    await host.sleepUntil('bad', Number.NaN)
    await held()
    const t = tracker()
    for (const g of groups) t.events(g, now + 200, id)
    // And what only a broken journal would send.
    const odd = [
      { t: 'step-start', name: 'x'.repeat(900), kind: 'do', index: 0, attempt: 1.5, at: now + 0.25, expectBy: Number.NaN }, // prettier-ignore
      { t: 'wait-start', name: 'w', kind: 'sleep', index: 0, until: Number.POSITIVE_INFINITY, at: now, expectBy: now }, // prettier-ignore
      { t: 'step-end', name: 'e', kind: 'do', index: 0, attempt: 1, status: 'errored', error: { name: 7, message: {} }, output: { not: 'text' }, at: now, expectBy: now }, // prettier-ignore
      { t: 'step-start', name: 'gone', kind: 'do', index: -1, attempt: 1, at: now, expectBy: now },
      { t: 'step-start', name: 'timeless', kind: 'do', index: 0, attempt: 1, at: Number.NaN, expectBy: now }, // prettier-ignore
      {
        t: 'step-start',
        name: 'kindless',
        kind: 'other',
        index: 0,
        attempt: 1,
        at: now,
        expectBy: now,
      },
      { t: 'run-end', status: 'complete', at: now + 300, stepKeys: ['do:0:never-reported', 'bogus', `do:0:${'z'.repeat(600)}`, 5] }, // prettier-ignore
    ] as unknown as JournalEvent[]
    t.events(odd, now + 301, { ...id, createdAt: Number.NaN })
    const d = JSON.parse(JSON.stringify(t.delivery())) as RunDelivery
    const keys = d.steps.map((x) => x.key)
    want(checkDelivery(d, Date.now()) !== null, `the app refuses what the tracker made of odd values: ${JSON.stringify(d).slice(0, 600)}`) // prettier-ignore
    want(keys.includes(`do:0:${'n'.repeat(512)}`) && keys.includes(`do:1:${'n'.repeat(512)}`), 'two long names cut to the same text became one step') // prettier-ignore
    want(keys.includes('do:0:(no name)') && keys.includes('sleep:0:nap') && keys.includes(`do:0:${'x'.repeat(512)}`), `steps kept: ${keys.map((k) => k.slice(0, 20))}`) // prettier-ignore
    want(
      !keys.some((k) => /gone|timeless|kindless/.test(k)),
      'an event that can not be placed was kept',
    )
    want(JSON.stringify(d.missingSteps) === '["do:0:never-reported"]', `missing steps: ${JSON.stringify(d.missingSteps).slice(0, 200)}`) // prettier-ignore
  })

  // The app refuses a time that is ahead of its clock, and with it everything sent after for that run.
  it('puts no time in the future, whatever clock the run reports from', () => {
    const now = 1_796_408_430_000
    const ahead = now + 600_000
    const t = tracker()
    t.events(
      [
        { t: 'run-start', at: ahead, expectBy: ahead + 30_000 },
        { t: 'step-start', ...step, attempt: 1, at: ahead + 10, expectBy: ahead + 99 },
        { t: 'step-end', ...step, attempt: 1, status: 'complete', at: ahead + 20, expectBy: ahead + 99 }, // prettier-ignore
        { t: 'wait-start', name: 'nap', kind: 'sleep', index: 0, until: ahead + 60_000, at: ahead + 30, expectBy: ahead + 90_000 }, // prettier-ignore
      ],
      now,
      { ...ID, createdAt: now - 1000 },
    )
    const d = JSON.parse(JSON.stringify(t.delivery())) as RunDelivery
    expect(checkDelivery(d, now)).not.toBeNull()
    expect(d.startedAt).toBe(now)
    expect(d.steps.map((x) => [x.startedAt, x.endedAt])).toEqual([[now, now], [now, null]]) // prettier-ignore
    // When a wait ends is rightly ahead.
    expect(d.steps[1]!.waitUntil).toBe(ahead + 60_000)
  })

  // The platform's own record comes in by another door than the journal's events, and is kept by the same rule.
  it("makes a delivery the app's check takes out of whatever the platform's record holds", () => {
    const now = 1_796_408_430_000
    const t = tracker()
    t.events([{ t: 'run-start', at: now - 5000, expectBy: now }], now - 4999, { ...ID, createdAt: now - 6000 }) // prettier-ignore
    t.probe({ kind: 'ended', status: 'terminated' }, now)
    const base = { kind: 'do', idx: 0, status: 'complete', attempt: 1, output: null, error: null, startedAt: now - 3000, endedAt: now - 2000, waitUntil: null } // prettier-ignore
    const steps = [
      { ...base, key: 'sleep:0:nap', name: 'nap', kind: 'sleep', status: 'waiting', attempt: 0, startedAt: now - 4000.5, endedAt: null, waitUntil: now - 2500.5 }, // prettier-ignore
      { ...base, key: 'do:0:big', name: 'big', output: 'x'.repeat(200_000) },
      { ...base, key: 'do:0:e', name: 'e', status: 'errored', error: { name: 5, message: {} } },
      { ...base, key: '__proto__', name: 'mislabelled' },
      { ...base, key: 'do:0:ahead', name: 'ahead', startedAt: now + 900_000, endedAt: now + 900_001 }, // prettier-ignore
      { ...base, key: 'do:0:long', name: 'y'.repeat(600) },
      { ...base, key: 'do:0:', name: '' },
      { ...base, key: 'do:0:half', name: 'half', idx: 0.5 },
      { ...base, key: 'do:0:far', name: 'far', idx: 99_999_999_999 },
      { ...base, key: 'do:0:kindless', name: 'kindless', kind: 'other' },
      { ...base, key: 'do:0:stateless', name: 'stateless', status: 'done' },
      { ...base, key: 'do:0:endless', name: 'endless', endedAt: Number.NaN },
      null,
    ]
    t.history({ steps, endedAt: now + 0.5 } as never, now + 1)
    const d = JSON.parse(JSON.stringify(t.delivery())) as RunDelivery
    expect(checkDelivery(d, now + 1)).not.toBeNull()
    expect(d.steps.map((x) => x.key).sort()).toEqual(['do:0:ahead', 'do:0:big', 'do:0:e', 'do:0:mislabelled', 'sleep:0:nap']) // prettier-ignore
    const by = Object.fromEntries(d.steps.map((x) => [x.name, x]))
    expect(by.big!.output).toHaveLength(64 * 1024)
    expect(by.e!.error).toEqual({ name: 'Error', message: '' })
    expect(by.nap).toMatchObject({
      startedAt: now - 4000,
      waitUntil: now - 2500,
      status: 'unknown',
    })
  })

  // Postgres refuses a NUL in a text, and a cut can leave half of a character pair: either would fail the
  // app's write on every try, and hold back everything sent after it.
  it('keeps no text that can not be stored, in a name, an output or an error', async () => {
    const { journal } = capture()
    expect(journal.ref('a\0b', 'do').name).toBe('a�b')
    expect(journal.ref('x'.repeat(511) + '😀', 'do').name).toBe('x'.repeat(511) + '�')
    expect(errorInfo(new Error('bad \0 \ud83d'))).toEqual({ name: 'Error', message: 'bad � �' })
    // An output is kept as its JSON, which writes a NUL as an escape; a cut can still halve a character pair.
    expect(valueText('a\0b', 100)).toBe('"a\\u0000b"')
    expect(valueText('😀😀', 4)).toBe('"😀\uFFFD')
    expect(valueText('fine 😀', 100)).toBe('"fine 😀"')
    expect(valueText(() => 1, 100)).toBeNull()
    const now = 1_796_408_430_000
    const t = tracker()
    t.events(
      [
        {
          t: 'step-start',
          name: 'n\0',
          kind: 'do',
          index: 0,
          attempt: 1,
          at: now - 9,
          expectBy: now,
        },
        { t: 'step-end', name: 'n\0', kind: 'do', index: 0, attempt: 1, status: 'errored', output: 'o\0', error: { name: '\udc00', message: 'm\0' }, at: now - 5, expectBy: now }, // prettier-ignore
        { t: 'run-end', status: 'errored', error: { name: 'E', message: '\0' }, at: now - 1, stepKeys: ['do:0:n\0', 'do:0:n�', 'do:0:n�'] }, // prettier-ignore
      ],
      now,
      { ...ID, createdAt: now - 100 },
    )
    t.probe({ kind: 'ended', status: 'errored', output: 'p\0', error: { name: 'E', message: 'q\0' } }, now + 10_000) // prettier-ignore
    const row = t.store.rows.get('do:0:n�')
    expect(row).toMatchObject({ name: 'n�', output: 'o�', error: '{"name":"�","message":"m�"}' }) // prettier-ignore
    expect(t.run.stepKeys).toEqual(['do:0:n�'])
    expect(checkDelivery(JSON.parse(JSON.stringify(t.delivery())), now + 10_000)).not.toBeNull()
  })
})
