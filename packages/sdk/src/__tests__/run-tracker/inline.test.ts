import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  checkDelivery,
  cleanEvent,
  createWorkflowContext,
  journaledHost,
  journaledRun,
  MAX_ATTEMPT,
  type JournalEvent,
  type WorkflowHost,
} from '../../index.js'
import { capture, permutations, passthrough, tracker } from '../fixtures/tracker.js'

const KEY = 'inline:0:tidy'
const node = { name: 'tidy', kind: 'inline' as const, index: 0 }
const mark = (what: 'start' | 'end' | 'failed', at: number, more: object = {}): JournalEvent =>
  ({ t: 'mark', ...node, what, at, expectBy: at + 1000, ...more }) as JournalEvent
const BOOM = { name: 'Error', message: 'boom' }

/** A tracker that has heard a run begin at 10. */
function started() {
  const t = tracker()
  t.events([{ t: 'run-start', at: 10, expectBy: 99 }], 11)
  return t
}

describe('an inline node in the tracker', () => {
  it('is a step of its own kind that ran once', () => {
    const t = started()
    t.events([mark('start', 20), mark('end', 25)], 26)
    expect(t.store.rows.get(KEY)).toMatchObject({ kind: 'inline', status: 'complete', attempt: 1, started_at: 20, ended_at: 25 }) // prettier-ignore
    expect(t.run.status).toBe('running')
  })

  it('keeps its first start and end and counts each time the code is run again', () => {
    const t = started()
    t.events([mark('start', 20), mark('end', 25)], 26)
    t.events([mark('start', 500)], 501)
    expect(t.store.rows.get(KEY)).toMatchObject({ status: 'running', attempt: 2, started_at: 20, ended_at: 25 }) // prettier-ignore
    t.events([mark('end', 505), mark('start', 900), mark('end', 901)], 902)
    expect(t.store.rows.get(KEY)).toMatchObject({ status: 'complete', attempt: 3, started_at: 20, ended_at: 25 }) // prettier-ignore
  })

  // Calls to the tracker can land in another order than they were made in: the step says how the run-through
  // that began last came out, not which mark landed last.
  it.each([
    ['both ran through', [mark('start', 20), mark('end', 25), mark('start', 500), mark('end', 505)], { status: 'complete', error: null, attempt: 2 }], // prettier-ignore
    ['the later one failed', [mark('start', 20), mark('end', 25), mark('start', 500), mark('failed', 505, { error: BOOM })], { status: 'errored', error: JSON.stringify(BOOM), attempt: 2 }], // prettier-ignore
    ['the earlier one failed', [mark('start', 20), mark('failed', 25, { error: BOOM }), mark('start', 500), mark('end', 505)], { status: 'complete', error: null, attempt: 2 }], // prettier-ignore
    ['the later one is still going', [mark('start', 20), mark('end', 25), mark('start', 500)], { status: 'running', error: null, attempt: 2 }], // prettier-ignore
    ['the earlier one failed and the later is still going', [mark('start', 20), mark('failed', 25, { error: BOOM }), mark('start', 500)], { status: 'running', error: null, attempt: 2 }], // prettier-ignore
    ['three, the middle one failed', [mark('start', 20), mark('end', 25), mark('start', 500), mark('failed', 505, { error: BOOM }), mark('start', 900), mark('end', 905)], { status: 'complete', error: null, attempt: 3 }], // prettier-ignore
  ])('comes out the same in whatever order its marks land: %s', (_, said, expected) => {
    for (const order of permutations(said)) {
      const t = started()
      for (const e of order) t.events([e], 1000)
      expect(t.store.rows.get(KEY), order.map((e) => `${(e as { what: string }).what}@${e.at}`).join(' ')).toMatchObject({ ...expected, started_at: 20, ended_at: 25 }) // prettier-ignore
    }
  })

  // A mark waits up to a second for the next thing the run says: a Worker stopped in that second loses it.
  it('ran as often as its ends say when a start was lost', () => {
    const t = started()
    t.events([mark('end', 25), mark('start', 500), mark('end', 505)], 506)
    expect(t.store.rows.get(KEY)).toMatchObject({ status: 'complete', attempt: 2, started_at: 25, ended_at: 25 }) // prettier-ignore
  })

  it('stays closed when a start lands after its run’s own code said the run completed', () => {
    const t = started()
    t.events([mark('start', 20), mark('end', 25)], 26)
    t.events([{ t: 'run-end', status: 'complete', at: 600 }], 601)
    t.events([mark('start', 500)], 602)
    expect(t.store.rows.get(KEY)).toMatchObject({ status: 'complete', attempt: 2, ended_at: 25 })
    expect(t.delivery().steps.every((x) => x.status === 'complete')).toBe(true)
    const late = started()
    late.events([mark('start', 20)], 21)
    late.events([{ t: 'run-end', status: 'complete', at: 600 }], 601)
    late.events([mark('start', 500)], 602)
    expect(late.store.rows.get(KEY)).toMatchObject({
      status: 'complete',
      attempt: 2,
      ended_at: 600,
    })
  })

  it('is failed with its own error when it says so, and complete when it then runs through', () => {
    const t = started()
    t.events([mark('start', 20), mark('failed', 25, { error: BOOM })], 26)
    expect(t.store.rows.get(KEY)).toMatchObject({ status: 'errored', attempt: 1, error: JSON.stringify(BOOM), ended_at: 25 }) // prettier-ignore
    t.events([mark('start', 500), mark('end', 505)], 506)
    expect(t.store.rows.get(KEY)).toMatchObject({ status: 'complete', error: null, attempt: 2 })
  })

  describe('left open when the run’s own code says the run is over', () => {
    const errored = (t: ReturnType<typeof tracker>, at: number) => {
      t.events([{ t: 'run-end', status: 'errored', error: BOOM, at }], at + 1)
      t.probe({ kind: 'ended', status: 'errored' }, at + 10_000)
    }

    it('is where a failed run stopped', () => {
      const t = started()
      t.events([mark('start', 20)], 21)
      errored(t, 30)
      expect(t.run.status).toBe('errored')
      expect(t.store.rows.get(KEY)).toMatchObject({ status: 'errored', error: JSON.stringify(BOOM), ended_at: 30 }) // prettier-ignore
      expect(t.delivery().steps.find((s) => s.key === KEY)).toMatchObject({ status: 'errored', error: BOOM }) // prettier-ignore
    })

    it('is where a failed run stopped on a later run of the code, with its first end kept', () => {
      const t = started()
      t.events([mark('start', 20), mark('end', 25), mark('start', 500)], 501)
      errored(t, 510)
      expect(t.store.rows.get(KEY)).toMatchObject({ status: 'errored', attempt: 2, started_at: 20, ended_at: 25 }) // prettier-ignore
    })

    // Left by a `continue` or a `return`, or its end was lost: the run went on to something else.
    it('is not blamed for a failed run when a step was heard from after it began', () => {
      const t = started()
      t.events([mark('start', 20)], 21)
      t.events([{ t: 'step-start', name: 's', kind: 'do', index: 0, attempt: 1, at: 22, expectBy: 99 }], 23) // prettier-ignore
      errored(t, 30)
      expect(t.store.rows.get(KEY)).toMatchObject({ status: 'running', error: null })
      expect(t.delivery().steps.find((s) => s.key === KEY)?.status).toBe('unknown')
    })

    // On a real account the sleep's end and the mark, made in the same millisecond as calls of their own,
    // reached the tracker the other way round: the node that threw was left as running.
    it.each([
      ['in the order they were made', false],
      ['the other way round', true],
    ])('is where a failed run stopped when what came before it lands %s', (_name, swapped) => {
      const t = started()
      t.events([{ t: 'wait-start', name: 'nap', kind: 'sleep', index: 0, until: 20, at: 12, expectBy: 99 }], 13) // prettier-ignore
      const napEnded: JournalEvent = { t: 'wait-end', name: 'nap', kind: 'sleep', index: 0, at: 20, expectBy: 99 } // prettier-ignore
      for (const e of swapped ? [mark('start', 20), napEnded] : [napEnded, mark('start', 20)])
        t.events([e], 21)
      errored(t, 30)
      expect(t.store.rows.get(KEY)).toMatchObject({ status: 'errored', error: JSON.stringify(BOOM) }) // prettier-ignore
    })

    it('is not blamed when a step said later by the code’s clock landed before it', () => {
      const t = started()
      t.events([{ t: 'step-start', name: 's', kind: 'do', index: 0, attempt: 1, at: 22, expectBy: 99 }], 23) // prettier-ignore
      t.events([mark('start', 20)], 24)
      errored(t, 30)
      expect(t.store.rows.get(KEY)).toMatchObject({ status: 'running', error: null })
    })

    it('is not blamed when a step failed with the run’s error in the same instant it began', () => {
      const t = started()
      t.events([mark('start', 20)], 21)
      t.events(
        [
          { t: 'step-start', name: 's', kind: 'do', index: 0, attempt: 1, at: 20, expectBy: 99 },
          { t: 'step-end', name: 's', kind: 'do', index: 0, attempt: 1, status: 'errored', error: BOOM, at: 20, expectBy: 99 }, // prettier-ignore
        ] as JournalEvent[],
        22,
      )
      errored(t, 30)
      expect(t.store.rows.get('do:0:s')).toMatchObject({ status: 'errored' })
      expect(t.store.rows.get(KEY)).toMatchObject({ status: 'running', error: null })
    })

    it('blames only the one begun last when several are open', () => {
      const t = started()
      t.events([mark('start', 20), { ...mark('start', 21), name: 'later' } as JournalEvent], 22)
      errored(t, 30)
      expect(t.store.rows.get('inline:0:later')?.status).toBe('errored')
      expect(t.store.rows.get(KEY)?.status).toBe('running')
    })

    it('ended when the run completed', () => {
      const t = started()
      t.events([mark('start', 20), mark('end', 25), mark('start', 500)], 501)
      t.events([{ ...mark('start', 502), name: 'never ended' } as JournalEvent], 503)
      t.events([{ t: 'run-end', status: 'complete', at: 600 }], 601)
      expect(t.store.rows.get(KEY)).toMatchObject({ status: 'complete', ended_at: 25 })
      expect(t.store.rows.get('inline:0:never ended')).toMatchObject({ status: 'complete', ended_at: 600 }) // prettier-ignore
      expect(t.delivery().steps.every((s) => s.status === 'complete')).toBe(true)
    })

    it('is not known to have ended when the platform ended the run', () => {
      const t = started()
      t.events([mark('start', 20)], 21)
      t.probe({ kind: 'ended', status: 'terminated' }, 5_000)
      expect(t.delivery().steps.find((s) => s.key === KEY)?.status).toBe('unknown')
    })
  })

  // A pause reaches the run's code as an error thrown from where it was.
  it('is running again, with its count kept, when the failure it reported was a pause', () => {
    const t = started()
    t.events([mark('start', 20), mark('failed', 25, { error: BOOM })], 26)
    t.events([{ t: 'run-end', status: 'errored', error: BOOM, at: 26 }], 27)
    t.probe({ kind: 'paused' }, 10_000)
    expect(t.store.rows.get(KEY)).toMatchObject({ status: 'running', error: null, attempt: 1 })
  })

  it.each([
    ['a mark of another kind', { ...mark('start', 20), kind: 'do' }],
    ['a step event of the inline kind', { t: 'step-start', ...node, attempt: 1, at: 20, expectBy: 30 }], // prettier-ignore
    ['a mark that says nothing known', { ...mark('start', 20), what: 'paused' }],
  ])('refuses %s', (_name, event) => {
    expect(cleanEvent(event as JournalEvent, 100)).toBeNull()
  })

  it('gives a failure that came with no error one the app takes', () => {
    expect(cleanEvent(mark('failed', 20), 100)).toMatchObject({ error: { name: 'Error', message: '' } }) // prettier-ignore
  })

  // The app sends a page the steps again when a delivery's revision has moved, not when the run was last
  // heard from: closing a node at the run's end moves the first and not the second.
  it('is delivered at a later revision when the run’s end closes it, though nothing more was heard', () => {
    const t = started()
    t.events([mark('start', 20)], 21)
    const before = t.delivery()
    t.ack(before.rev, 22)
    t.events([{ t: 'run-end', status: 'complete', at: 20 }], 31)
    const after = t.delivery()
    expect(after.steps.map((s) => [s.key, s.status])).toEqual([[KEY, 'complete']])
    expect(after.checkedAt).toBe(before.checkedAt)
    expect(after.rev).toBeGreaterThan(before.rev)
  })

  it('is delivered as a step the app’s check takes, listed as missing when it never reported', () => {
    const t = started()
    t.events([mark('start', 20), mark('end', 25)], 26)
    t.events([{ t: 'run-end', status: 'complete', at: 30, stepKeys: [KEY, 'inline:1:tidy'] }], 31)
    const d = checkDelivery(JSON.parse(JSON.stringify(t.delivery())), 1_000)
    expect(d?.steps.map((s) => [s.key, s.kind])).toEqual([[KEY, 'inline']])
    expect(d?.missingSteps).toEqual(['inline:1:tidy'])
  })

  // The app takes no count past a million: one more would have every later delivery of the run refused.
  it('counts no further than the app takes, however often the code is run again', () => {
    const t = started()
    t.events([mark('start', 20), mark('end', 25)], 26)
    const row = t.store.rows.get(KEY)!
    t.store.saveStep({ ...row, attempt: MAX_ATTEMPT, attempts: JSON.stringify({ starts: MAX_ATTEMPT, ends: MAX_ATTEMPT, lastStart: 20, lastEnd: 25 }) }) // prettier-ignore
    t.events([mark('start', 30), mark('end', 35)], 36)
    expect(t.store.rows.get(KEY)).toMatchObject({ attempt: MAX_ATTEMPT, status: 'complete' })
    expect(checkDelivery(JSON.parse(JSON.stringify(t.delivery())), 1_000)).not.toBeNull()
  })

  // The platform keeps no record of an inline node, so reading it for one finds nothing and costs a call.
  it.each([
    ['one that never reported', [] as JournalEvent[], [KEY], false],
    ['one left open when its run failed after other work', [mark('start', 20)], [KEY], false],
    ['a step that never reported beside it', [mark('start', 20), mark('end', 25)], [KEY, 'do:0:charge'], true], // prettier-ignore
  ])(
    'has the platform’s record read at its run’s end only for a step: %s',
    (_, marks, stepKeys, read) => {
      const t = started()
      if (marks.length) t.events(marks, 26)
      t.events([{ t: 'wait-start', name: 'nap', kind: 'sleep', index: 0, until: 28, at: 27, expectBy: 99 } as JournalEvent, { t: 'wait-end', name: 'nap', kind: 'sleep', index: 0, at: 28, expectBy: 99 } as JournalEvent], 29) // prettier-ignore
      t.events([{ t: 'run-end', status: 'errored', error: BOOM, at: 30, stepKeys: [...stepKeys, 'sleep:0:nap'] }], 31) // prettier-ignore
      t.probe({ kind: 'ended', status: 'errored', error: BOOM }, 20_000)
      expect(t.run.status).toBe('errored')
      expect(t.wantsHistory()).toBe(read)
    },
  )
})

describe('an inline node in the journal', () => {
  afterEach(() => vi.useRealTimers())
  const flowOf = (host: WorkflowHost) =>
    createWorkflowContext({ env: {}, event: { payload: null, timestamp: new Date(), instanceId: 'r' }, host }) // prettier-ignore
  const said = (groups: JournalEvent[][]) =>
    groups.map((g) => g.map((e) => (e.t === 'mark' ? `${e.what} ${e.name}#${e.index}` : e.t)))

  it('rides with the next thing the run says, at no call of its own', async () => {
    const { journal, groups } = capture()
    const flow = flowOf(journaledHost(passthrough, journal))
    flow.mark('tidy', 'start')
    flow.mark('tidy', 'end')
    expect(groups).toEqual([])
    await flow.step('s', async () => 1)
    expect(said(groups)[0]).toEqual(['start tidy#0', 'end tidy#0', 'step-start', 'step-end'])
  })

  it('goes on its own after a second with nothing else said', async () => {
    vi.useFakeTimers()
    const { journal, groups } = capture()
    journaledHost(passthrough, journal).mark?.('tidy', 'start')
    await vi.advanceTimersByTimeAsync(999)
    expect(groups).toEqual([])
    await vi.advanceTimersByTimeAsync(1)
    expect(said(groups)).toEqual([['start tidy#0']])
  })

  // An event held for 50 ms must not wait the second a mark may.
  it('does not hold back an event that is held less long', async () => {
    vi.useFakeTimers()
    const { journal, groups } = capture()
    journaledHost(passthrough, journal).mark?.('tidy', 'start')
    journal.waitEnded({ name: 'w', kind: 'sleep', index: 0 }, undefined, undefined, true)
    await vi.advanceTimersByTimeAsync(60)
    expect(said(groups)).toEqual([['start tidy#0', 'wait-end']])
  })

  it('goes with the run’s end, and is listed among the steps the run reached', async () => {
    const { journal, groups } = capture()
    const flow = flowOf(journaledHost(passthrough, journal))
    await journaledRun(journal, async () => {
      flow.mark('tidy', 'start')
      flow.mark('tidy', 'end')
    })
    const events = groups.flat()
    expect(events.map((e) => e.t)).toEqual(['run-start', 'mark', 'mark', 'run-end'])
    expect(events.at(-1)).toMatchObject({ stepKeys: [KEY] })
  })

  it('counts each use of a name in one run of the code, and pairs an end with the start before it', async () => {
    const { journal, groups } = capture()
    const flow = flowOf(journaledHost(passthrough, journal))
    for (let i = 0; i < 2; i++) {
      flow.mark('tidy', 'start')
      flow.mark('tidy', 'end')
    }
    // An end with nothing begun says nothing.
    flow.mark('tidy', 'end')
    await flow.step('s', async () => 1)
    expect(said(groups)[0]).toEqual(['start tidy#0', 'end tidy#0', 'start tidy#1', 'end tidy#1', 'step-start', 'step-end']) // prettier-ignore
  })

  it('notes the start and the end of code run through `inline`, and gives its value back', async () => {
    const { journal, groups } = capture()
    const flow = flowOf(journaledHost(passthrough, journal))
    expect(await flow.inline('tidy', () => 7)).toBe(7)
    expect(await flow.inline('tidy', async () => 'x')).toBe('x')
    await flow.step('s', async () => 1)
    expect(said(groups)[0].slice(0, 4)).toEqual(['start tidy#0', 'end tidy#0', 'start tidy#1', 'end tidy#1']) // prettier-ignore
  })

  it('notes a failure of code run through `inline` with its error, and throws it on', async () => {
    const { journal, groups } = capture()
    const flow = flowOf(journaledHost(passthrough, journal))
    const boom = new Error('boom')
    await expect(flow.inline('tidy', () => Promise.reject(boom))).rejects.toBe(boom)
    await flow.step('s', async () => 1)
    expect(groups[0][1]).toMatchObject({ t: 'mark', what: 'failed', error: BOOM })
  })

  it('never fails the run: a host that throws from a mark, or has none, changes nothing', async () => {
    const throwing: WorkflowHost = {
      ...passthrough,
      mark: () => {
        throw new Error('no journal')
      },
    }
    for (const host of [throwing, passthrough]) {
      const flow = flowOf(host)
      expect(() => flow.mark('tidy', 'start')).not.toThrow()
      expect(await flow.inline('tidy', () => 7)).toBe(7)
    }
    // No host at all: a context that only makes HTTP calls.
    expect(await createWorkflowContext({ env: {}, event: { payload: null, timestamp: new Date(), instanceId: 'r' } }).inline('tidy', () => 7)).toBe(7) // prettier-ignore
  })

  // The whole way: an inline step's code throws, and the tracker says which node it was.
  it('is the failed node of a run whose inline code threw between its marks', async () => {
    const { journal, groups } = capture()
    const flow = flowOf(journaledHost(passthrough, journal))
    await journaledRun(journal, async () => {
      await flow.step('s', async () => 1)
      flow.mark('tidy', 'start')
      throw new Error('boom')
    }).catch(() => {})
    const t = tracker()
    const now = Date.now()
    for (const g of groups) t.events(g, now)
    t.probe({ kind: 'ended', status: 'errored' }, now + 10_000)
    expect(t.store.rows.get(KEY)).toMatchObject({ status: 'errored', error: JSON.stringify(BOOM) })
    expect(t.store.rows.get('do:0:s')?.status).toBe('complete')
  })
})
