import { describe, expect, it } from 'vitest'
import { checkDelivery, type JournalEvent, type RunDelivery } from '../../index.js'
import { ID, KEY, permutations, step, tracker } from '../fixtures/tracker.js'

const failed = (n: number) => ({ name: 'Error', message: `try ${n} failed` })
const start = (n: number, at: number): JournalEvent => ({ t: 'step-start', ...step, attempt: n, at, expectBy: at + 99 }) // prettier-ignore
const end = (n: number, at: number, status: 'retrying' | 'errored' | 'complete'): JournalEvent => ({
  t: 'step-end',
  ...step,
  attempt: n,
  status,
  error: status === 'complete' ? undefined : failed(n),
  at,
  expectBy: at + 99,
})
const tries = (t: ReturnType<typeof tracker>) => t.delivery().steps.find((s) => s.key === KEY)!.attempts // prettier-ignore

describe("a step's tries", () => {
  const retried = [start(1, 10), end(1, 20, 'retrying'), start(2, 30), end(2, 40, 'retrying'), start(3, 50), end(3, 60, 'complete')] // prettier-ignore

  it('keeps when each began and ended and what it failed with', () => {
    const t = tracker()
    t.events(retried, 100)
    expect(tries(t)).toEqual([
      { n: 1, startedAt: 10, endedAt: 20, error: failed(1) },
      { n: 2, startedAt: 30, endedAt: 40, error: failed(2) },
      { n: 3, startedAt: 50, endedAt: 60, error: null },
    ])
  })

  it('is the same list in whatever order the events land', () => {
    const first = tracker()
    first.events(retried, 100)
    const expected = JSON.stringify(first.store.rows.get(KEY)?.attempts)
    // Every order of the last four events, and each event alone in its own batch.
    for (const order of permutations(retried.slice(2))) {
      const t = tracker()
      t.events(retried.slice(0, 2), 100)
      order.forEach((e, i) => t.events([e], 101 + i))
      expect(JSON.stringify(t.store.rows.get(KEY)?.attempts)).toBe(expected)
    }
  })

  it('changes nothing when the same words land again', () => {
    const t = tracker()
    t.events(retried, 100)
    const rev = t.run.rev
    t.events(retried, 200)
    // A replay says a recorded failure again, at a later time.
    t.events([end(2, 900, 'retrying')], 901)
    expect(t.run.rev).toBe(rev)
  })

  it('keeps the last ten of a step that is tried more often', () => {
    const t = tracker()
    const many = Array.from({ length: 14 }, (_, i) => [start(i + 1, i * 10), end(i + 1, i * 10 + 5, 'retrying')]).flat() // prettier-ignore
    t.events(many, 1000)
    expect(tries(t).map((a) => a.n)).toEqual([5, 6, 7, 8, 9, 10, 11, 12, 13, 14])
    expect(t.store.rows.get(KEY)?.attempt).toBe(14)
  })

  it('starts the list over when the step runs anew after its own end', () => {
    const t = tracker()
    t.events([...retried, { t: 'run-end', status: 'complete', at: 70 }], 100)
    t.events([{ t: 'run-start', at: 5000, expectBy: 5100 }, start(1, 5010)], 5020)
    expect(tries(t)).toEqual([{ n: 1, startedAt: 5010, endedAt: null, error: null }])
  })

  it("cuts a try's error, and the app takes what is delivered", () => {
    const now = 1_796_408_430_000
    const t = tracker()
    const long: JournalEvent = { ...end(1, now - 5, 'retrying'), error: { name: 'E', message: 'm'.repeat(5000) } } as JournalEvent // prettier-ignore
    t.events([start(1, now - 9), long], now, { ...ID, createdAt: now - 100 })
    expect(tries(t)[0]!.error!.message).toHaveLength(512)
    expect(t.store.rows.get(KEY)!.error).toContain('m'.repeat(5000))
    const d = JSON.parse(JSON.stringify(t.delivery())) as RunDelivery
    expect(checkDelivery(d, now)?.steps[0]!.attempts).toEqual(tries(t))
  })

  it('has none for a wait', () => {
    const t = tracker()
    t.events([{ t: 'wait-start', name: 'nap', kind: 'sleep', index: 0, until: 500, at: 10, expectBy: 600 }], 11) // prettier-ignore
    expect(t.delivery().steps[0]!.attempts).toEqual([])
  })

  it("takes the tries the platform's record adds, and keeps its own", () => {
    const t = tracker()
    t.events([start(1, 10), end(1, 20, 'retrying'), start(2, 30)], 100)
    t.probe({ kind: 'ended', status: 'terminated' }, 1000)
    const record = { key: KEY, name: 's', kind: 'do' as const, idx: 0, status: 'errored' as const, attempt: 3, output: null, error: failed(3), startedAt: 10, endedAt: 60, waitUntil: null } // prettier-ignore
    t.history(
      {
        steps: [{ ...record, attempts: [{ n: 1, startedAt: 11, endedAt: 25, error: { name: 'X', message: 'other' } }, { n: 2, startedAt: 30, endedAt: 40, error: failed(2) }, { n: 3, startedAt: 50, endedAt: 60, error: failed(3) }, { n: 0.5 } as never, null as never] }], // prettier-ignore
        endedAt: 900,
      },
      2000,
    )
    expect(tries(t)).toEqual([
      { n: 1, startedAt: 10, endedAt: 20, error: failed(1) },
      { n: 2, startedAt: 30, endedAt: 40, error: failed(2) },
      { n: 3, startedAt: 50, endedAt: 60, error: failed(3) },
    ])
  })
})

describe("the check of a delivery's tries", () => {
  const now = 1_796_408_430_000
  const t = tracker()
  t.events([start(1, now - 9), end(1, now - 5, 'retrying'), start(2, now - 3)], now, { ...ID, createdAt: now - 100 }) // prettier-ignore
  const real = JSON.parse(JSON.stringify(t.delivery())) as RunDelivery
  const withTries = (attempts: unknown) => ({ ...real, steps: [{ ...real.steps[0], attempts }] })
  const one = real.steps[0]!.attempts[0]!

  it.each<[string, unknown]>([
    ['no list of tries', undefined],
    ['more tries than are kept', Array.from({ length: 11 }, (_, i) => ({ ...one, n: i + 1 }))],
    ['a try twice', [one, one]],
    [
      'tries out of order',
      [
        { ...one, n: 2 },
        { ...one, n: 1 },
      ],
    ],
    ['a try numbered 0', [{ ...one, n: 0 }]],
    ['a try ended in the future', [{ ...one, endedAt: now + 3_600_000 }]],
    ["a try's error past its length", [{ ...one, error: { name: 'E', message: 'x'.repeat(513) } }]],
    ['a try that is no object', ['first']],
  ])('refuses %s', (_what, attempts) => {
    expect(checkDelivery(withTries(attempts), now)).toBeNull()
  })

  it('gives back the fields of a try and nothing else', () => {
    const d = checkDelivery(withTries([{ ...one, extra: 'x', error: { ...one.error, stack: 'y' } }]), now)! // prettier-ignore
    expect(d.steps[0]!.attempts).toEqual([one])
  })
})
