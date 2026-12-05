import { describe, expect, it } from 'vitest'
import {
  checkDelivery,
  DEPLOY_CHARS,
  journaledHost,
  journaledRun,
  NOT_KEPT,
  type JournalEvent,
  type RunDelivery,
  type WorkflowHost,
} from '../../index.js'
import { capture, held, ID, passthrough, tracker } from '../fixtures/tracker.js'
import { STEP_NAME_CHARS } from '../../run-tracker/wire.js'

// A Worker that runs many workflows' code keeps their journals and hosts their trackers itself. It says
// which deploy each run is pinned to, and what of a run's own words its journal may keep.

const created = (at: number): JournalEvent => ({ t: 'created', at, expectBy: at + 30_000 })

describe('the deploy a run is pinned to', () => {
  const now = 1_796_408_430_000

  it('is kept with the run from whoever names it first, and goes with every delivery', () => {
    const t = tracker()
    t.events([created(now)], now, { ...ID, createdAt: 0 })
    expect(t.delivery().deploy).toBeUndefined()
    // The run's own first line says it, where the start path did not.
    t.events([{ t: 'run-start', at: now + 5, expectBy: now + 99 }], now + 6, { ...ID, deploy: 'dep-1' }) // prettier-ignore
    expect(t.delivery().deploy).toBe('dep-1')
    // A run stays on the deploy it started with, whatever is said after.
    t.events([{ t: 'run-end', status: 'complete', output: null, at: now + 9 }], now + 10, { ...ID, deploy: 'dep-2' }) // prettier-ignore
    expect(t.delivery().deploy).toBe('dep-1')
  })

  it('is no part of which run a batch is of: the same run with and without it', () => {
    const t = tracker()
    t.events([created(now)], now, { ...ID, deploy: 'dep-1', createdAt: 0 })
    const generation = t.run.generation
    t.events([{ t: 'run-start', at: now + 5, expectBy: now + 99 }], now + 6, ID)
    expect(t.run.generation).toBe(generation)
    expect(t.delivery().deploy).toBe('dep-1')
  })

  it.each<[string, unknown, boolean]>([
    ['a deployment’s id', 'dep_01HZX', true],
    ['none', undefined, true],
    ['an empty one', '', false],
    ['one longer than is kept', 'd'.repeat(DEPLOY_CHARS + 1), false],
    ['one that is no text', 7, false],
    ['one with a NUL in it', 'dep\0x', false],
  ])('a batch naming %s is taken or not', (_, deploy, taken) => {
    const t = tracker()
    const given = { ...ID, createdAt: 0, ...(deploy !== undefined && { deploy }) } as typeof ID
    t.events([created(now)], now, given)
    // A batch that is not taken leaves no run behind: the app would refuse every delivery of it.
    expect(t.run !== undefined).toBe(taken)
    if (taken) expect(t.run.deploy).toBe(deploy)
  })

  it('is checked on a delivery like the rest of it', () => {
    const t = tracker()
    t.events([created(now)], now, { ...ID, deploy: 'dep-1', createdAt: 0 })
    const real = JSON.parse(JSON.stringify(t.delivery())) as RunDelivery
    expect(checkDelivery(real, now)).toEqual(real)
    const { deploy: _deploy, ...without } = real
    expect(checkDelivery(without, now)).toEqual(without)
    for (const deploy of ['', 'd'.repeat(DEPLOY_CHARS + 1), 7, null, 'dep\0x']) {
      expect(checkDelivery({ ...real, deploy }, now)).toBeNull()
    }
  })
})

describe('what a journal keeps of a run’s own words', () => {
  const SECRET = 'sk_live_abcdef'
  const clean = (text: string) => text.split(SECRET).join('[secret]')
  const kept = {
    name: clean,
    output: (value: unknown) => JSON.parse(clean(JSON.stringify(value ?? null))) as unknown,
    error: (error: unknown) => new Error(clean(String((error as Error)?.message ?? error))),
  }
  const said = (groups: JournalEvent[][]) => JSON.stringify(groups)

  it('writes down what the filter answers, while the run goes on with what it said', async () => {
    const { journal, groups } = capture()
    const asked: string[] = []
    const host: WorkflowHost = {
      ...passthrough,
      do: async (name, _config, fn) => (asked.push(name), fn({ attempt: 1 })),
      sleep: async (name) => void asked.push(name),
      waitForEvent: async (name) => (asked.push(name), { token: SECRET }) as never,
    }
    const flow = journaledHost(host, journal, kept)
    const out = await flow.do(`charge ${SECRET}`, {}, async () => ({ key: SECRET }))
    await flow.sleep(`nap ${SECRET}`, 1)
    const event = await flow.waitForEvent(`wait ${SECRET}`, { type: 'go', timeout: 1000 })
    const failed = await flow
      .do('fails', {}, async () => {
        throw new Error(`refused ${SECRET}`)
      })
      .catch((error: Error) => error)
    await held()

    // The engine and the run's code have every word as the code said it.
    expect(asked).toEqual([`charge ${SECRET}`, `nap ${SECRET}`, `wait ${SECRET}`, 'fails'])
    expect(out).toEqual({ key: SECRET })
    expect(event).toEqual({ token: SECRET })
    expect(failed.message).toBe(`refused ${SECRET}`)

    // The journal has none of them.
    expect(said(groups)).not.toContain(SECRET)
    const t = tracker()
    for (const group of groups) t.events(group, Date.now())
    expect([...t.store.rows.values()].map((row) => [row.name, row.status])).toEqual([
      ['charge [secret]', 'complete'],
      ['nap [secret]', 'complete'],
      ['wait [secret]', 'complete'],
      ['fails', 'errored'],
    ])
    expect(t.store.rows.get('do:0:charge [secret]')?.output).toBe('{"key":"[secret]"}')
    expect(t.store.rows.get('event:0:wait [secret]')?.output).toBe('{"token":"[secret]"}')
    expect(t.store.rows.get('do:0:fails')?.error).toContain('refused [secret]')
  })

  // A name is kept up to a length. One longer is looked through before it is cut: cut first, the start of a
  // word the filter takes out would be left where the cut fell.
  it('looks through a long name whole before cutting it to the length kept', async () => {
    const { journal, groups } = capture()
    const flow = journaledHost(passthrough, journal, kept)
    const before = 'x'.repeat(STEP_NAME_CHARS - 4)
    await flow.do(`${before}${SECRET} after`, {}, async () => 1)
    flow.mark?.(`${before}${SECRET} after`, 'start')
    await flow.sleep(`${before}${SECRET} after`, 1)
    await held()
    const names = groups.flat().flatMap((e) => ('name' in e ? [e.name] : []))
    expect(names.length).toBeGreaterThanOrEqual(3)
    for (const name of names) {
      expect(name).toHaveLength(STEP_NAME_CHARS)
      expect(name.startsWith(before)).toBe(true)
      // Nothing of the word, not even its first letters.
      expect(name.slice(before.length)).toBe('[sec')
    }
    // With nothing to look through it, a name is cut as it always was.
    const plain = capture()
    await journaledHost(passthrough, plain.journal).do(`${before}${SECRET}`, {}, async () => 1)
    await held()
    expect(plain.groups.flat().flatMap((e) => ('name' in e ? [e.name] : []))[0]).toBe(
      `${before}${SECRET}`.slice(0, STEP_NAME_CHARS),
    )
  })

  it('keeps an inline node’s name and error as filtered, and pairs its end with its start', async () => {
    const { journal, groups } = capture()
    const flow = journaledHost(passthrough, journal, kept)
    // A mark waits a moment for company: the run's end takes it along.
    await journaledRun(journal, async () => {
      flow.mark!(`tidy ${SECRET}`, 'start')
      flow.mark!(`tidy ${SECRET}`, 'failed', new Error(`broke on ${SECRET}`))
    })
    expect(said(groups)).not.toContain(SECRET)
    const t = tracker()
    for (const group of groups) t.events(group, Date.now())
    expect(t.store.rows.get('inline:0:tidy [secret]')).toMatchObject({ status: 'errored' })
    expect(t.store.rows.get('inline:0:tidy [secret]')?.error).toContain('broke on [secret]')
  })

  it('keeps nothing of what a filter could not look through, and still runs the step', async () => {
    const { journal, groups } = capture()
    const broken = () => {
      throw new Error('cannot look through this')
    }
    const flow = journaledHost(passthrough, journal, {
      name: broken,
      output: broken,
      error: broken,
    })
    expect(await flow.do(`charge ${SECRET}`, {}, async () => ({ key: SECRET }))).toEqual({
      key: SECRET,
    })
    await flow
      .do(`fails ${SECRET}`, {}, async () => {
        throw new Error(`refused ${SECRET}`)
      })
      .catch(() => {})
    await held()
    expect(said(groups)).not.toContain(SECRET)
    const t = tracker()
    for (const group of groups) t.events(group, Date.now())
    const rows = [...t.store.rows.values()]
    // Both steps under the one name that says nothing: the second use of it.
    expect(rows.map((row) => [row.name, row.idx, row.status])).toEqual([
      [NOT_KEPT, 0, 'complete'],
      [NOT_KEPT, 1, 'errored'],
    ])
    expect(rows[0]!.output).toBe(JSON.stringify(NOT_KEPT))
    expect(rows[1]!.error).toContain(NOT_KEPT)
  })
})
