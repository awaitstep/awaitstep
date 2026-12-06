import { describe, expect, it } from 'vitest'
import { checkDelivery, type RunDelivery } from '../../index.js'
import { ID, step, tracker } from '../fixtures/tracker.js'

/** A delivery a tracker really builds, as it reads once it has been sent. */
function realDelivery(now: number): RunDelivery {
  const t = tracker()
  const id = { ...ID, createdAt: now - 60 }
  t.events([{ t: 'step-start', ...step, attempt: 1, at: now - 50, expectBy: now + 99 }], now - 40, id) // prettier-ignore
  t.events([{ t: 'step-end', ...step, attempt: 1, status: 'errored', error: { name: 'Error', message: 'm' }, output: null, at: now - 30, expectBy: now + 99 }], now - 20, id) // prettier-ignore
  return JSON.parse(JSON.stringify(t.delivery())) as RunDelivery
}

describe('checkDelivery', () => {
  const now = 1_796_408_430_000
  const real = realDelivery(now)

  it("takes the tracker's own delivery", () => {
    expect(checkDelivery(real, now)).toEqual(real)
  })

  it.each<[string, unknown]>([
    ['nothing', null],
    ['a list', [real]],
    ['a generation from the future', { ...real, generation: now + 3_600_000 }],
    ['a generation as text', { ...real, generation: String(real.generation) }],
    ['a revision past what a number holds', { ...real, runRev: Number.MAX_SAFE_INTEGER + 2 }],
    // A database keeps a revision in 32 bits: one past that would fail the write, for good.
    ['a run revision past what is stored', { ...real, rev: 2 ** 31, runRev: 2 ** 31 }],
    ['a revision past what is stored', { ...real, rev: 2 ** 31 }],
    ['a step revision past what is stored', { ...real, rev: 2 ** 31, steps: [{ ...real.steps[0], rev: 2 ** 31 }] }], // prettier-ignore
    ['a status there is none of', { ...real, status: 'done' }],
    ['steps that are not a list', { ...real, steps: {} }],
    ['a step key that is not one', { ...real, steps: [{ ...real.steps[0], key: '__proto__' }] }],
    ["a step under another step's key", { ...real, steps: [{ ...real.steps[0], key: 'do:0:other' }] }], // prettier-ignore
    ['an output past the limit', { ...real, output: 'x'.repeat(70_000) }],
    ['an error past the limit', { ...real, error: { name: 'E', message: 'x'.repeat(9000) } }],
    ['missing steps that are not keys', { ...real, missingSteps: [1, 2] }],
    ['a step changed after the delivery says it ends', { ...real, steps: [{ ...real.steps[0], rev: real.rev + 1 }] }], // prettier-ignore
    ['a step twice', { ...real, steps: [real.steps[0], real.steps[0]] }],
    ['a gap in the steps', { ...real, steps: [, real.steps[0]] }], // eslint-disable-line no-sparse-arrays -- a gap is the case
    ['a name with a NUL in it', { ...real, steps: [{ ...real.steps[0], name: 'a\0b', key: 'do:0:a\0b' }] }], // prettier-ignore
    ['half a character pair', { ...real, output: 'cut \ud83d' }],
    ['a wait that ends past any platform\'s longest', { ...real, steps: [{ ...real.steps[0], waitUntil: Number.MAX_SAFE_INTEGER }] }], // prettier-ignore
    ['a minus zero', { ...real, runRev: -0 }],
    ['more steps than a tracker keeps', { ...real, stepCount: 200_001 }],
    ['an empty tenant', { ...real, tenant: '' }],
    ['an empty workflow', { ...real, workflow: '' }],
  ])('refuses %s', (_what, body) => {
    expect(checkDelivery(body, now)).toBeNull()
  })

  // Whoever holds a key can sign anything: what the receiver stores is what was checked and nothing beside it.
  it('gives back the fields of a delivery and nothing else that was in the body', () => {
    const body = JSON.parse(
      JSON.stringify({
        ...real,
        extra: 'x'.repeat(1000),
        error: { name: 'E', message: 'm', stack: 'y'.repeat(1000) },
        steps: [{ ...real.steps[0], extra: 1, error: { name: 'E', message: 'm', stack: 'z' } }],
      }).replace('"extra":1', '"extra":1,"__proto__":{"polluted":true}'),
    )
    const d = checkDelivery(body, now)!
    expect(d).not.toBe(body)
    expect(Object.keys(d).sort()).toEqual(Object.keys(real).sort())
    expect(d.error).toEqual({ name: 'E', message: 'm' })
    expect(Object.keys(d.steps[0]!).sort()).toEqual(Object.keys(real.steps[0]!).sort())
    expect(Object.hasOwn(d.steps[0]!, '__proto__')).toBe(false)
    expect(d.steps[0]!.error).toEqual({ name: 'E', message: 'm' })
  })
})
