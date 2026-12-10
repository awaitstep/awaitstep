import { describe, expect, it } from 'vitest'
import {
  checkDelivery,
  cleanEvent,
  createWorkflowContext,
  journaledHost,
  journaledRun,
  type JournalEvent,
} from '../../index.js'
import { capture, passthrough, permutations, tracker } from '../fixtures/tracker.js'

// A block is a loop or parallel run as code around steps of its own. Its code runs again from the top after
// every sleep, wait and restart, saying start (and often end) again each time: it is still one run of it.

const KEY = 'block:0:each'
const block = { name: 'each', kind: 'block' as const, index: 0 }
const mark = (what: 'start' | 'end' | 'failed', at: number, more: object = {}): JournalEvent =>
  ({ t: 'mark', ...block, what, at, expectBy: at + 1000, ...more }) as JournalEvent
const BOOM = { name: 'Error', message: 'boom' }

function started() {
  const t = tracker()
  t.events([{ t: 'run-start', at: 10, expectBy: 99 }], 11)
  return t
}

describe('a block in the tracker', () => {
  it.each([
    // Began, slept inside, was replayed to its end, then replayed past again after a later sleep.
    ['replayed to its end and past it', [mark('start', 20), mark('start', 500), mark('end', 505), mark('start', 900), mark('end', 901)], { status: 'complete', error: null, started_at: 20, ended_at: 505 }], // prettier-ignore
    ['still going after a replay', [mark('start', 20), mark('start', 500)], { status: 'running', error: null, started_at: 20, ended_at: null }], // prettier-ignore
    ['failed on its replay', [mark('start', 20), mark('start', 500), mark('failed', 505, { error: BOOM })], { status: 'errored', error: JSON.stringify(BOOM), started_at: 20, ended_at: 505 }], // prettier-ignore
  ])(
    'is one run, from its first start to its first end, in whatever order the marks land: %s',
    (_, said, expected) => {
      for (const order of permutations(said)) {
        const t = started()
        for (const e of order) t.events([e], 1000)
        const label = order.map((e) => `${(e as { what: string }).what}@${e.at}`).join(' ')
        expect(t.store.rows.get(KEY), label).toMatchObject({
          ...expected,
          kind: 'block',
          attempt: 1,
        })
      }
    },
  )

  it('ended with its run when the run completed and its end never landed', () => {
    const t = started()
    t.events([mark('start', 20)], 21)
    t.events([{ t: 'run-end', status: 'complete', at: 600 }], 601)
    expect(t.store.rows.get(KEY)).toMatchObject({ status: 'complete', ended_at: 600 })
    const delivery = t.delivery()
    expect(delivery.steps.find((s) => s.key === KEY)).toMatchObject({ kind: 'block', status: 'complete', attempts: [] }) // prettier-ignore
    expect(checkDelivery(JSON.parse(JSON.stringify(delivery)), 1000)).not.toBeNull()
  })

  it('is kept by the event cleaner as a block’s mark', () => {
    expect(cleanEvent(mark('start', 20), 1000)).toMatchObject({
      t: 'mark',
      kind: 'block',
      what: 'start',
    })
  })
})

describe('flow.block through the journal', () => {
  const flowOf = (journal: ReturnType<typeof capture>['journal']) =>
    createWorkflowContext({ env: {}, event: { payload: null, timestamp: new Date(), instanceId: 'r' }, host: journaledHost(passthrough, journal) }) // prettier-ignore
  const marks = (groups: JournalEvent[][]) =>
    groups.flat().flatMap((e) => (e.t === 'mark' ? [`${e.kind}:${e.what}`] : []))

  it('reports the block’s start and end under its own kind, apart from an inline node of the same name', async () => {
    const { journal, groups } = capture()
    const flow = flowOf(journal)
    await journaledRun(journal, async () => {
      await flow.block('each', async () => flow.inline('each', () => 1))
    })
    expect(marks(groups)).toEqual(['block:start', 'inline:start', 'inline:end', 'block:end'])
    expect(groups.flat().at(-1)).toMatchObject({ stepKeys: [KEY, 'inline:0:each'] })
  })

  it('reports a block that threw as failed, and lets the error through', async () => {
    const { journal, groups } = capture()
    const flow = flowOf(journal)
    await expect(
      journaledRun(journal, () => flow.block('each', () => Promise.reject(new Error('boom')))),
    ).rejects.toThrow('boom')
    expect(marks(groups)).toEqual(['block:start', 'block:failed'])
    const failed = groups.flat().find((e) => e.t === 'mark' && e.what === 'failed')
    expect(failed).toMatchObject({ error: { message: 'boom' } })
  })
})
