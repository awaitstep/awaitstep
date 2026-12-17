import { setTimeout as sleep } from 'node:timers/promises'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  CALL_REPORT_BODY_BYTES,
  CALL_REPORT_KIND,
  CALL_TICKET_HEADER,
  checkCallReport,
  REPORT_KIND_HEADER,
  verifiedKey,
  type CallReport,
} from '@awaitstep/sdk'
import type { ScriptIR } from '@awaitstep/ir'
import { generateScriptBundle } from '../codegen/generate.js'
import { cloudflarePlatformHelper } from '../codegen/runtime-module.js'

// The paths the emitted bundle reaches the report's rules by.
vi.mock('#awaitstep/run-tracker/call-report', () => import('@awaitstep/sdk'))
vi.mock('#awaitstep/run-tracker/signing', () => import('@awaitstep/sdk'))
vi.mock('#awaitstep/run-tracker/wire', () => import('@awaitstep/sdk'))

const { CALL_DEPTH_HEADER, reportedHandlers, reportedSchedule } =
  await import('../runtime/tracker/call-reporter.js')

const ENV = {
  AWAITSTEP_REPORT_URL: 'https://api.example.com/api/run-reports',
  AWAITSTEP_REPORT_TOKEN: 'claims.secret',
}

interface Sent {
  url: string
  headers: Headers
  body: string
}

let sent: Sent[]
let answers: number[]
let background: Promise<unknown>[]
const execution = { waitUntil: (work: Promise<unknown>) => void background.push(work) }

beforeEach(() => {
  sent = []
  answers = []
  background = []
  vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
    sent.push({ url, headers: new Headers(init.headers), body: String(init.body) })
    return new Response('{"ok":true}', { status: answers.shift() ?? 202 })
  })
})

afterEach(() => {
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

/** The reports sent once everything left running has ended, each as the app would take it. */
async function reports(): Promise<CallReport[]> {
  await Promise.all(background)
  return sent.map(({ body }) => {
    const report = checkCallReport(JSON.parse(body), Date.now())
    if (!report) throw new Error(`Not a report the app takes: ${body}`)
    return report
  })
}

/** Timers a report waits on, without the clock its signing runs by. */
const fakeTimers = () => vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] })

/**
 * Runs those timers on until everything left running has ended. Between steps a real millisecond is let
 * pass, so work that waits on no timer (signing) ends before the clock moves on, as a Worker's clock stands
 * still while its code runs.
 */
async function settled(): Promise<void> {
  let done = false
  void Promise.allSettled(background).then(() => (done = true))
  while (!done) {
    await vi.advanceTimersByTimeAsync(500)
    await sleep(1)
  }
}

const post = (body: string, headers: Record<string, string> = {}) =>
  new Request('https://fn.example.com/', {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...headers },
    body,
  })

describe('a function’s reported handlers', () => {
  const handlers = (fetch: (request: Request) => Response | Promise<Response>) =>
    reportedHandlers({ fetch })

  it('answer as the function does and report the call once it has, signed as a call’s report', async () => {
    const response = await handlers(async (request) =>
      Response.json({ got: await request.json() }),
    ).fetch(post('{"city":"paris"}'), ENV, execution)
    expect(await response.json()).toEqual({ got: { city: 'paris' } })
    expect(await reports()).toEqual([
      expect.objectContaining({
        ticket: null,
        trigger: 'direct',
        params: '{"city":"paris"}',
        contentType: 'application/json',
        responseStatus: 200,
        output: '{"got":{"city":"paris"}}',
        error: null,
      }),
    ])
    const [{ url, headers, body }] = sent as [Sent]
    expect(url).toBe(ENV.AWAITSTEP_REPORT_URL)
    expect(headers.get(REPORT_KIND_HEADER)).toBe(CALL_REPORT_KIND)
    const signedAs = (kind: 'call-report' | 'run-report') =>
      verifiedKey(
        () => 'secret',
        (name) => headers.get(name),
        kind,
        body,
      )
    expect(await signedAs('call-report')).toBe('claims')
    expect(await signedAs('run-report')).toBeNull()
  })

  it('says a call from another workflow or function is one, by the header the runtime sends', async () => {
    expect(cloudflarePlatformHelper('30 days')).toContain(
      `AWAITSTEP_CALL_DEPTH_HEADER = "${CALL_DEPTH_HEADER}"`,
    )
    await handlers(() => new Response('ok')).fetch(
      post('{}', { [CALL_DEPTH_HEADER]: '1' }),
      ENV,
      execution,
    )
    expect((await reports())[0]).toMatchObject({ trigger: 'workflow' })
  })

  // The ticket is the app's to read: code that passes its headers on, or logs them, is given none.
  it('hands back what a call carried as the app’s ticket, which the function’s own code never sees', async () => {
    const answer = new Response('done', { status: 201 })
    let seen: { ticket: string | null; body: string } | undefined
    const response = await handlers(async (request) => {
      seen = { ticket: request.headers.get(CALL_TICKET_HEADER), body: await request.text() }
      return answer
    }).fetch(post('{"city":"paris"}', { [CALL_TICKET_HEADER]: 'a.ticket' }), ENV, execution)
    expect(response).toBe(answer)
    expect(seen).toEqual({ ticket: null, body: '{"city":"paris"}' })
    expect((await reports())[0]).toMatchObject({
      ticket: 'a.ticket',
      params: '{"city":"paris"}',
      responseStatus: 201,
    })
  })

  // Anyone can send a public address requests: past what the app keeps in a minute, they cost no report.
  it('reports no more requests in a minute than the app keeps, and answers the rest all the same', async () => {
    fakeTimers()
    vi.setSystemTime(Date.now() + 10 * 60_000)
    const answering = handlers(() => new Response('ok'))
    for (let n = 0; n < 125; n++) {
      expect(await (await answering.fetch(post('{}'), ENV, execution)).text()).toBe('ok')
    }
    await settled()
    expect(sent).toHaveLength(120)
    vi.setSystemTime(Date.now() + 61_000)
    await answering.fetch(post('{}'), ENV, execution)
    await settled()
    expect(sent).toHaveLength(121)
  })

  // A scanner's guesses and a browser's /favicon.ico are answered and cost the real calls nothing.
  it('reports nothing for an answer that turned the request away, and keeps its room for real calls', async () => {
    fakeTimers()
    vi.setSystemTime(Date.now() + 20 * 60_000)
    const refusal = new WeakSet<Response>()
    const answering = reportedHandlers(
      {
        fetch(request: Request) {
          const response = new Response('ok', { status: request.url.endsWith('/') ? 200 : 404 })
          if (response.status === 404) refusal.add(response)
          return response
        },
      },
      { turnedAway: (response) => refusal.has(response) },
    )
    const get = (path: string) => answering.fetch(new Request(`https://fn.example.com${path}`), ENV, execution) // prettier-ignore
    for (let n = 0; n < 100; n++) expect((await get('/favicon.ico')).status).toBe(404)
    for (let n = 0; n < 120; n++) expect((await get('/')).status).toBe(200)
    await settled()
    expect(sent).toHaveLength(120)
    // The next minute starts with its room whole, for the tests after this one.
    vi.setSystemTime(Date.now() + 61_000)
    await get('/')
    await settled()
  })

  it('keeps a request’s query string as its inputs when it has no body', async () => {
    await handlers(() => new Response('ok')).fetch(
      new Request('https://fn.example.com/?city=paris&tag=a&tag=b'),
      ENV,
      execution,
    )
    expect((await reports())[0]).toMatchObject({
      params: '{"city":"paris","tag":["a","b"]}',
      contentType: null,
    })
  })

  it('reports a call that threw, and still throws', async () => {
    const failing = handlers(() => {
      throw new TypeError('x is not a function')
    })
    await expect(failing.fetch(post('{}'), ENV, execution)).rejects.toThrow('x is not a function')
    expect(await reports()).toEqual([
      expect.objectContaining({
        responseStatus: null,
        error: { name: 'TypeError', message: 'x is not a function' },
      }),
    ])
  })

  // Anyone can send the header: only the app can tell its own ticket, so nothing is left unreported for it.
  it('reports a call that threw whatever ticket it carried', async () => {
    const failing = handlers(() => {
      throw new Error('boom')
    })
    await expect(
      failing.fetch(post('{}', { [CALL_TICKET_HEADER]: 'made.up' }), ENV, execution),
    ).rejects.toThrow('boom')
    expect(await reports()).toEqual([
      expect.objectContaining({ ticket: 'made.up', error: { name: 'Error', message: 'boom' } }),
    ])
  })

  it('counts a call’s time to when it ended, not to when its body was read', async () => {
    fakeTimers()
    // A body that never ends, which the function never reads: reading it is given up on long after the
    // call threw, and the report does not wait for it to be let go.
    const body = new ReadableStream<Uint8Array>({ start: (c) => c.enqueue(new Uint8Array([123])) })
    const request = new Request('https://fn.example.com/', { method: 'POST', body, duplex: 'half' } as RequestInit) // prettier-ignore
    const failing = handlers(async () => {
      await new Promise((resolve) => setTimeout(resolve, 40))
      throw new Error('boom')
    })
    const call = failing.fetch(request, ENV, execution).catch(() => {})
    await vi.advanceTimersByTimeAsync(40)
    await call
    await settled()
    expect((await reports())[0]).toMatchObject({ durationMs: 40, params: null })
  })

  it('measures a call that waited on nothing by a wait of its own, which is not counted as the call’s', async () => {
    fakeTimers()
    // The clock stood still through the call, and the reporter's own timer moves it: under a millisecond.
    await handlers(() => new Response('ok')).fetch(post('{}'), ENV, execution)
    await settled()
    expect((await reports())[0]).toMatchObject({ durationMs: 1 })
  })

  it('leaves a call unmeasured where nothing moves the clock, and never waits long on the cache', async () => {
    fakeTimers()
    const stood = Date.now()
    const now = vi.spyOn(Date, 'now').mockReturnValue(stood)
    // A cache whose look never comes back.
    vi.stubGlobal('caches', { default: { match: () => new Promise(() => {}) } })
    await handlers(() => new Response('ok')).fetch(post('{}'), ENV, execution)
    await settled()
    now.mockRestore()
    expect(sent).toHaveLength(1)
    expect(JSON.parse((sent[0] as Sent).body)).toMatchObject({ durationMs: 0 })
  })

  it('sends a report no longer than the app reads, without the call’s body when it must', async () => {
    // Within every field's limit in characters, and far past the report's in bytes.
    const body = '\u0001'.repeat(100 * 1024)
    await handlers(() => new Response('\u0001'.repeat(64 * 1024))).fetch(post(body), ENV, execution)
    const [report] = await reports()
    expect(new TextEncoder().encode(sent[0]!.body).byteLength).toBeLessThanOrEqual(CALL_REPORT_BODY_BYTES) // prettier-ignore
    expect(report).toMatchObject({ params: null, contentType: null })
    expect(report!.output).toHaveLength(64 * 1024)
  })

  it('keeps no part of a body too long to keep, and cuts a long answer', async () => {
    const long = 'x'.repeat(200 * 1024)
    await handlers(() => new Response(long)).fetch(post(long), ENV, execution)
    const [report] = await reports()
    expect(report!.params).toBeNull()
    expect(report!.output).toHaveLength(64 * 1024)
  })

  it('tries a report again only where the app could not be reached', async () => {
    fakeTimers()
    answers = [503, 429]
    await handlers(() => new Response('ok')).fetch(post('{}'), ENV, execution)
    await settled()
    expect(sent).toHaveLength(2)
  })

  // A Worker is left about 30 s after its answer: a try that could not end in time is not begun.
  it('gives a report up before the time a Worker is left to send it in runs out', async () => {
    fakeTimers()
    let tries = 0
    vi.stubGlobal('fetch', (_url: string, init: RequestInit) => {
      tries++
      return new Promise((_resolve, reject) => {
        // As fetch does: a signal already aborted fails the request at once.
        if (init.signal!.aborted) reject(new Error('aborted'))
        init.signal!.addEventListener('abort', () => reject(new Error('aborted')))
      })
    })
    await handlers(() => new Response('ok')).fetch(post('{}'), ENV, execution)
    const began = Date.now()
    await settled()
    expect(tries).toBe(3)
    expect(Date.now() - began).toBeLessThanOrEqual(25_500)
  })

  it.each([
    ['no address', { AWAITSTEP_REPORT_TOKEN: 'claims.secret' }],
    ['no token', { AWAITSTEP_REPORT_URL: ENV.AWAITSTEP_REPORT_URL }],
  ])('report nothing with %s, and change nothing of the answer', async (_what, env) => {
    const answer = new Response('ok')
    const response = await handlers(() => answer).fetch(
      post('{}', { [CALL_TICKET_HEADER]: 'a.ticket' }),
      env,
      execution,
    )
    expect(response).toBe(answer)
    expect(await reports()).toEqual([])
  })

  it('never fail a call over a report that cannot be sent', async () => {
    vi.stubGlobal('fetch', async () => {
      throw new TypeError('fetch failed')
    })
    fakeTimers()
    const response = await handlers(() => new Response('ok')).fetch(post('{}'), ENV, execution)
    expect(await response.text()).toBe('ok')
    await settled()
    await expect(Promise.all(background)).resolves.toBeDefined()
  })
})

describe('a schedule’s reported run', () => {
  it('reports what the run gave back, with the schedule’s params', async () => {
    const result = await reportedSchedule(ENV, execution, { region: 'eu' }, async () => ({
      sent: 3,
    }))
    expect(result).toEqual({ sent: 3 })
    expect(await reports()).toEqual([
      expect.objectContaining({
        trigger: 'schedule',
        params: '{"region":"eu"}',
        responseStatus: null,
        output: '{"sent":3}',
        error: null,
      }),
    ])
  })

  it('reports the answer of a run that called the function’s own handler', async () => {
    await reportedSchedule(ENV, execution, undefined, async () => Response.json({ ok: true }))
    expect((await reports())[0]).toMatchObject({
      params: null,
      responseStatus: 200,
      output: '{"ok":true}',
    })
  })

  it('reports a run that threw, and still throws', async () => {
    await expect(
      reportedSchedule(ENV, execution, undefined, async () => {
        throw new Error('The scheduled call was answered with 500')
      }),
    ).rejects.toThrow('answered with 500')
    expect((await reports())[0]).toMatchObject({
      trigger: 'schedule',
      error: { name: 'Error', message: 'The scheduled call was answered with 500' },
    })
  })
})

describe('a function’s generated entry', () => {
  const ir: ScriptIR = {
    kind: 'script',
    metadata: { name: 'digest', version: 1, createdAt: '2026-01-01T00:00:00Z', updatedAt: '2026-01-01T00:00:00Z' }, // prettier-ignore
    nodes: [
      { id: 'a', type: 'step', name: 'a', position: { x: 0, y: 0 }, version: '1.0.0', provider: 'cloudflare', data: { code: 'return 1;' } }, // prettier-ignore
    ],
    edges: [],
    entryNodeId: 'a',
  }
  const schedules = [{ cron: '0 8 * * *', timezone: 'UTC' }]
  const entryOf = (options: Parameters<typeof generateScriptBundle>[1]) => {
    const bundle = generateScriptBundle(ir, options)
    return {
      entry: bundle.files.find((file) => file.path === 'awaitstep/entry.ts')!.source,
      paths: bundle.files.map((file) => file.path),
    }
  }

  it('reports every request and every schedule run when its deploy reports', () => {
    const { entry, paths } = entryOf({ schedules, reportRuns: true })
    expect(entry).toContain('export default awaitstepReportedHandlers(awaitstepHandlers);')
    expect(entry).toContain('awaitstepReportedSchedule(env, ctx, schedule.params, () => awaitstepScheduledCall(schedule.params, env, ctx))') // prettier-ignore
    // The schedule reaches the function's own handler unreported: its run is recorded once.
    expect(entry).toContain('const fetchHandler = awaitstepHandlers.fetch')
    expect(paths).toEqual(
      expect.arrayContaining([
        'awaitstep/run-tracker-cloudflare/call-reporter.ts',
        'awaitstep/run-tracker/call-report.ts',
        'awaitstep/run-tracker/signing.ts',
        'awaitstep/run-tracker/wire.ts',
      ]),
    )
    // No Durable Object and none of the tracker: a call is over when it is reported.
    expect(paths.some((path) => path.endsWith('run-tracker-object.ts'))).toBe(false)
  })

  it('carries no reporter where its deploy reports nowhere', () => {
    const { entry, paths } = entryOf({ schedules })
    expect(entry).not.toContain('awaitstepReported')
    expect(paths.some((path) => path.includes('run-tracker'))).toBe(false)
  })
})
