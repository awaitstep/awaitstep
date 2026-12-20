import { describe, expect, it } from 'vitest'
import { SETTLED_READS } from '../lib/test-session-stream.js'
import {
  TEST_LOG_LINES,
  TEST_POLL_MS,
  TEST_WAIT_MAX_SECONDS,
  followTestRun,
  testOnce,
  type TestClock,
} from '../mcp/tools/tests.js'
import type { CallApi } from '../mcp/tools/tool.js'

// How test_workflow waits for a run: what it reads, when it stops, and that
// whatever happens the agent gets the run's id back, so it checks again
// instead of testing (and running the code for real) again.

const IDS = { sessionId: 's-1', instanceId: 'inst-1' }

/** A clock that moves only when the tool waits. */
function fakeClock(): TestClock & { waits: number } {
  let now = 0
  const clock = {
    waits: 0,
    now: () => now,
    wait: async (ms: number) => {
      clock.waits++
      now += ms
    },
  }
  return clock
}

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })

/** The run's reads, one answer per read (the last repeats), and the session's logs. */
function fakeApi(runs: (() => Response)[], logs: unknown[] = []): CallApi & { calls: string[] } {
  let read = 0
  const calls: string[] = []
  const api = async (path: string, init?: { method?: string }) => {
    calls.push(`${init?.method ?? 'GET'} ${path}`)
    if (path.includes('/logs')) {
      const query = new URL(path, 'http://x').searchParams
      const after = Number(query.get('after') ?? 0)
      const entries = query.get('at') === 'end' ? [] : logs.slice(after)
      return json({ entries, cursor: String(logs.length) })
    }
    if (path.includes('/instances/')) {
      return runs[Math.min(read++, runs.length - 1)]!()
    }
    if (path.includes('/trigger')) {
      logs.push({ text: 'this run' })
      return json({ status: 200, body: { instanceId: 'inst-1' } })
    }
    if (path.includes('/test-sessions')) return json({ session: { id: 's-1' } }, 201)
    throw new Error(`unexpected ${path}`)
  }
  return Object.assign(api, { calls })
}

const run =
  (status: string, settled = false) =>
  () =>
    json({ instance: { status }, settled })
const body = (result: { content: unknown[] }) =>
  JSON.parse((result.content[0] as { text: string }).text)

describe('followTestRun', () => {
  it('reads until the run settles, then the logs once', async () => {
    const clock = fakeClock()
    const api = fakeApi([run('queued'), run('running'), run('complete', true)], ['a', 'b'])
    const result = await followTestRun(api, {}, IDS, { deadline: 60_000 }, clock)
    expect(body(result)).toEqual({
      ...IDS,
      done: true,
      run: { status: 'complete' },
      logs: ['a', 'b'],
      logsAfter: '2',
    })
    expect(clock.waits).toBe(2)
    expect(api.calls.filter((c) => c.includes('/logs'))).toHaveLength(1)
  })

  it('takes a final status with a step still open as done after a few reads', async () => {
    const clock = fakeClock()
    const api = fakeApi([run('complete', false)])
    const result = await followTestRun(api, {}, IDS, { deadline: 60_000 }, clock)
    expect(body(result).done).toBe(true)
    expect(api.calls.filter((c) => c.includes('/instances/'))).toHaveLength(SETTLED_READS)
  })

  it('stops at once for a run that waits, and says it waits', async () => {
    const clock = fakeClock()
    const result = await followTestRun(
      fakeApi([run('waiting')]),
      {},
      IDS,
      { deadline: 60_000 },
      clock,
    )
    expect(body(result)).toMatchObject({ done: false, run: { status: 'waiting' } })
    expect(body(result).note).toContain('waiting')
    expect(clock.waits).toBe(0)
  })

  it('hands back the ids when the wait runs out', async () => {
    const clock = fakeClock()
    const result = await followTestRun(
      fakeApi([run('running')]),
      {},
      IDS,
      { deadline: 3 * TEST_POLL_MS },
      clock,
    )
    expect(body(result)).toMatchObject({ ...IDS, done: false, run: { status: 'running' } })
    expect(body(result).note).toContain('get_test_run')
  })

  it('keeps the ids and the logs when a read is refused mid-wait', async () => {
    const clock = fakeClock()
    const api = fakeApi([run('running'), () => json({ error: 'Too many requests' }, 429)], ['a'])
    const result = await followTestRun(api, {}, IDS, { deadline: 60_000 }, clock)
    expect(result.isError).toBe(true)
    expect(body(result)).toMatchObject({
      ...IDS,
      done: false,
      error: expect.stringContaining('HTTP 429'),
      run: { status: 'running' },
      logs: ['a'],
    })
  })

  it('keeps the newest log lines and says how many it cut', async () => {
    const lines = Array.from({ length: TEST_LOG_LINES + 5 }, (_, i) => i)
    const result = await followTestRun(
      fakeApi([run('complete', true)], lines),
      {},
      IDS,
      { deadline: 0 },
      fakeClock(),
    )
    const answer = body(result)
    expect(answer.logs).toHaveLength(TEST_LOG_LINES)
    expect(answer.logs[0]).toBe(5)
    expect(answer.logsCut).toBe(5)
  })
})

describe('testOnce', () => {
  it('counts the wait from the call, and returns only the logs after its trigger', async () => {
    const clock = fakeClock()
    const api = fakeApi([run('running')], ['an earlier run'])
    const result = await testOnce(api, { id: 'wf-1' }, clock)
    expect(clock.now()).toBeLessThanOrEqual(TEST_WAIT_MAX_SECONDS * 1000)
    expect(body(result)).toMatchObject({ ...IDS, done: false, logs: [{ text: 'this run' }] })
  })

  it('returns a function’s own answer, and a refused trigger with the session id', async () => {
    const answered = fakeApi([])
    const api: CallApi = async (path, init) =>
      path.includes('/trigger')
        ? json({ status: 400, body: { instanceId: 'inst-1', error: 'bad payload' } })
        : answered(path, init)
    // Not 2xx: whatever its body names, no run started.
    expect(body(await testOnce(api, { id: 'wf-1' }, fakeClock()))).toMatchObject({
      sessionId: 's-1',
      response: { status: 400 },
    })
    const refused: CallApi = async (path, init) =>
      path.includes('/trigger') ? json({ error: 'Too many requests' }, 429) : answered(path, init)
    const result = await testOnce(refused, { id: 'wf-1' }, fakeClock())
    expect(result.isError).toBe(true)
    expect(body(result)).toMatchObject({ sessionId: 's-1', error: expect.stringContaining('429') })
  })
})
