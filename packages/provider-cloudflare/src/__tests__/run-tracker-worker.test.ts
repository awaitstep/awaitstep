import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { Miniflare } from 'miniflare'
import type { WorkflowIR, WorkflowNode } from '@awaitstep/ir'
import {
  checkDelivery,
  reportCredentials,
  signedHeaders,
  verifiedKey,
  type RunDelivery,
} from '@awaitstep/sdk'
import { generateWorkflowBundle } from '../codegen/generate.js'
import { RUN_TRACKER_BINDING, RUN_TRACKER_CLASS } from '../codegen/run-tracker.js'
import { NodeWranglerDeployer } from '../deploy/node-deployer.js'
import { flushRun } from '../run-flush.js'

// A real generated Worker, built by wrangler and run in workerd, with an app that takes its deliveries: the
// journal, the tracker's Durable Object, the signed delivery and the signed flush route, end to end.

const TOKEN = 'eyJ3IjoidzEifQ.c2VjcmV0LW9mLXRoZS1kZXBsb3k'
const credentials = reportCredentials(TOKEN)!

function node(id: string, type: string, name: string, data: Record<string, unknown>): WorkflowNode {
  return {
    id,
    type,
    name,
    position: { x: 0, y: 0 },
    version: '1.0.0',
    provider: 'cloudflare',
    data,
  }
}

/** A step, a sleep, a step that reads the first one's value (so that value is kept as its output). */
const workflow = (nap: string): WorkflowIR => ({
  metadata: { name: 'Orders', version: 1, createdAt: '', updatedAt: '' },
  entryNodeId: 'charge',
  nodes: [
    node('charge', 'step', 'Charge', { code: 'return { charged: 42 };' }),
    node('nap', 'sleep', 'Nap', { duration: nap }),
    node('ship', 'step', 'Ship', { code: 'return Charge.charged + 1;' }),
  ],
  edges: [
    { id: 'e1', source: 'charge', target: 'nap' },
    { id: 'e2', source: 'nap', target: 'ship' },
  ],
})

/** A step that fails twice before it passes, a wait for an event, then a step that fails for good. */
const eventful: WorkflowIR = {
  metadata: { name: 'Orders', version: 1, createdAt: '', updatedAt: '' },
  entryNodeId: 'flaky',
  nodes: [
    node('flaky', 'step', 'Flaky', {
      code: 'if (ctx.attempt < 3) throw new Error("not yet"); return 1;',
      retryLimit: 2,
      retryDelay: '1 second',
      backoff: 'constant',
    }),
    node('wait', 'wait_for_event', 'Approval', { eventType: 'go', timeout: '1 minute' }),
    node('boom', 'step', 'Boom', { code: 'throw new Error("boom");', retryLimit: 0 }),
  ],
  edges: [
    { id: 'e1', source: 'flaky', target: 'wait' },
    { id: 'e2', source: 'wait', target: 'boom' },
  ],
}

/**
 * A step, inline code that reads its value, a sleep, then a step: the inline code is no step of the
 * platform's. With `fails`, the inline code after the sleep throws.
 */
const inlined = (fails: boolean): WorkflowIR => ({
  metadata: { name: 'Orders', version: 1, createdAt: '', updatedAt: '' },
  entryNodeId: 'charge',
  nodes: [
    node('charge', 'step', 'Charge', { code: 'return { charged: 42 };' }),
    node('tidy', 'step', 'Tidy', { code: 'const tidied = Charge.charged + 1;', inline: true }),
    node('nap', 'sleep', 'Nap', { duration: '1 second' }),
    node('check', 'step', 'Check', {
      code: fails ? 'throw new Error("inline boom");' : 'const checked = tidied + 1;',
      inline: true,
    }),
    node('ship', 'step', 'Ship', { code: 'return Charge.charged + 1;' }),
  ],
  edges: [
    { id: 'e1', source: 'charge', target: 'tidy' },
    { id: 'e2', source: 'tidy', target: 'nap' },
    { id: 'e3', source: 'nap', target: 'check' },
    { id: 'e4', source: 'check', target: 'ship' },
  ],
})

interface App {
  url: string
  deliveries: RunDelivery[]
  /** Requests whose signature did not hold. */
  refused: number
  /** While set, the app answers 503 to everything: it is down. */
  down: boolean
  /** How many requests it turned away while down. */
  turnedAway: number
  close(): Promise<void>
}

/** The app's side of a delivery: the signature checked, the delivery kept, the ack its `rev`. */
async function app(): Promise<App> {
  const deliveries: RunDelivery[] = []
  const state = { refused: 0, down: false, turnedAway: 0 }
  const server: Server = createServer((req, res) => {
    const chunks: Buffer[] = []
    req.on('data', (chunk: Buffer) => chunks.push(chunk))
    req.on('end', () => {
      if (state.down) {
        state.turnedAway++
        res.writeHead(503).end()
        return
      }
      const body = Buffer.concat(chunks).toString('utf8')
      const header = (name: string) => {
        const value = req.headers[name]
        return typeof value === 'string' ? value : null
      }
      void verifiedKey(
        (key) => (key === credentials.key ? credentials.secret : undefined),
        header,
        'run-report',
        body,
      ).then((key) => {
        const delivery = key ? checkDelivery(JSON.parse(body), Date.now()) : null
        if (!delivery) {
          state.refused++
          res.writeHead(401).end()
          return
        }
        deliveries.push(delivery)
        res.writeHead(202, { 'content-type': 'application/json' })
        res.end(JSON.stringify({ rev: delivery.rev }))
      })
    })
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const { port } = server.address() as AddressInfo
  return {
    url: `http://127.0.0.1:${port}/api/run-reports`,
    deliveries,
    get refused() {
      return state.refused
    },
    get down() {
      return state.down
    },
    set down(value: boolean) {
      state.down = value
    },
    get turnedAway() {
      return state.turnedAway
    },
    close: () => new Promise((resolve) => server.close(() => resolve())),
  }
}

async function until<T>(read: () => T | undefined, ms = 20_000): Promise<T> {
  const deadline = Date.now() + ms
  for (;;) {
    const found = read()
    if (found !== undefined) return found
    if (Date.now() > deadline) throw new Error('not seen in time')
    await new Promise((resolve) => setTimeout(resolve, 50))
  }
}

interface Deployed {
  mf: Miniflare
  config: Record<string, unknown>
  /** Starts a run through the Worker's own fetch handler. */
  start(): Promise<string>
  flush(body: string, headers: Record<string, string>): Promise<{ status: number; run: unknown }>
}

/** The workflow built by wrangler as a deploy builds it, and run in workerd with its tracker's class. */
async function deployed(ir: WorkflowIR, reportsUrl: string | null): Promise<Deployed> {
  // With nowhere to report, the Worker still carries the tracker's class, as every deployed workflow does.
  const bundle = generateWorkflowBundle(
    ir,
    reportsUrl ? { reportRuns: true } : { runTracker: true },
  )
  const build = await new NodeWranglerDeployer().build(bundle, {
    kind: 'workflow',
    workflowId: 'tracked-wf',
    workflowName: 'Orders',
    className: bundle.entryClass,
    compatibilityDate: '2026-01-01',
  })
  const mf = new Miniflare({
    modules: build.modules.map((module) => ({
      type: 'ESModule' as const,
      path: module.name,
      contents: new TextDecoder().decode(module.content),
    })),
    compatibilityDate: '2026-01-01',
    compatibilityFlags: ['nodejs_compat'],
    workflows: { WORKFLOW: { name: 'orders', className: 'Orders' } },
    durableObjects: { [RUN_TRACKER_BINDING]: { className: RUN_TRACKER_CLASS, useSQLite: true } },
    ...(reportsUrl && {
      bindings: { AWAITSTEP_REPORT_URL: reportsUrl, AWAITSTEP_REPORT_TOKEN: TOKEN },
    }),
  })
  await mf.ready
  return {
    mf,
    config: build.wranglerConfig,
    async start() {
      const res = await mf.dispatchFetch('http://worker/', { method: 'POST', body: '{}' })
      expect(res.status).toBe(200)
      return ((await res.json()) as { instanceId: string }).instanceId
    },
    async flush(body, headers) {
      const res = await mf.dispatchFetch('http://worker/__awaitstep/flush', {
        method: 'POST',
        headers,
        body,
      })
      const text = await res.text()
      return { status: res.status, run: text ? JSON.parse(text) : null }
    },
  }
}

describe('a deployed workflow that reports its own runs, run in workerd', () => {
  let reports: App
  /** One whose sleep is over in a second, and one that sleeps for an hour. */
  let quick: Deployed
  let slow: Deployed
  let failing: Deployed
  /** One that reports nowhere. */
  let idle: Deployed
  /** Two with inline nodes: one that runs through, one whose inline code throws. */
  let inline: Deployed
  let inlineFailing: Deployed

  const last = (runId: string) => reports.deliveries.findLast((d) => d.runId === runId)
  /** Every step the app has been sent for a run, the latest of each. */
  const steps = (runId: string) => {
    const byKey = new Map<string, RunDelivery['steps'][number]>()
    for (const delivery of reports.deliveries) {
      if (delivery.runId !== runId) continue
      for (const step of delivery.steps) byKey.set(`${step.kind}:${step.name}:${step.index}`, step)
    }
    return [...byKey.values()]
  }
  const signedFlush = async (runId: string) => {
    const body = JSON.stringify({ runId })
    return slow.flush(body, await signedHeaders(credentials, 'flush', body))
  }

  beforeAll(async () => {
    reports = await app()
    ;[quick, slow, failing, idle, inline, inlineFailing] = await Promise.all([
      deployed(workflow('1 second'), reports.url),
      deployed(workflow('1 hour'), reports.url),
      deployed(eventful, reports.url),
      deployed(workflow('1 second'), null),
      deployed(inlined(false), reports.url),
      deployed(inlined(true), reports.url),
    ])
  }, 240_000)

  afterAll(async () => {
    await Promise.all([
      quick?.mf.dispose(),
      slow?.mf.dispose(),
      failing?.mf.dispose(),
      idle?.mf.dispose(),
      inline?.mf.dispose(),
      inlineFailing?.mf.dispose(),
    ])
    await reports?.close()
  })

  it('binds the tracker’s class in the config it deploys with', () => {
    expect(quick.config.durable_objects).toEqual({
      bindings: [{ name: 'AWAITSTEP_RUN_TRACKER', class_name: 'AwaitstepRunTracker' }],
    })
    expect(quick.config.migrations).toEqual([
      { tag: 'awaitstep-v1', new_sqlite_classes: ['AwaitstepRunTracker'] },
    ])
  })

  // Cloudflare refuses a deploy that leaves out a class an earlier one created, so the class is in every
  // deployed workflow. One with nowhere to report runs as it always did, and sends nothing.
  it('carries the class, bound, when its runs report nowhere, and runs all the same', async () => {
    expect(idle.config.durable_objects).toEqual(quick.config.durable_objects)
    expect(idle.config.migrations).toEqual(quick.config.migrations)
    const runId = await idle.start()
    // Not the tracker's route: the Worker's own handler answers, as for any path.
    const flushed = await idle.flush(JSON.stringify({ runId }), {})
    expect(flushed.status).toBe(200)
    await new Promise((resolve) => setTimeout(resolve, 2_000))
    expect(last(runId)).toBeUndefined()
  })

  it('delivers a run’s end with every step and its output, signed, with nothing asked of it', async () => {
    const runId = await quick.start()
    const end = await until(() => {
      const delivery = last(runId)
      return delivery?.status === 'complete' ? delivery : undefined
    })
    expect(end).toMatchObject({
      workflow: 'workflow',
      runId,
      status: 'complete',
      endedBy: 'workflow',
    })
    const sent = steps(runId)
    expect(sent.map((step) => [step.name, step.kind, step.index, step.status])).toEqual(
      expect.arrayContaining([
        ['Charge (charge)', 'do', 0, 'complete'],
        ['Nap (nap)', 'sleep', 0, 'complete'],
        ['Ship (ship)', 'do', 0, 'complete'],
      ]),
    )
    expect(sent).toHaveLength(3)
    const charge = sent.find((step) => step.name === 'Charge (charge)')
    expect(JSON.parse(charge?.output ?? 'null')).toEqual({ charged: 42 })
    expect(charge?.attempts).toHaveLength(1)
    expect(reports.refused).toBe(0)
  }, 60_000)

  it('says where a sleeping run is, and until when', async () => {
    const runId = await slow.start()
    const sleeping = await until(() => {
      const nap = steps(runId).find((step) => step.kind === 'sleep')
      return nap?.status === 'waiting' ? nap : undefined
    })
    expect(sleeping.waitUntil).toBeGreaterThan(Date.now() + 3_000_000)
    expect(last(runId)?.status).toBe('waiting')
  }, 60_000)

  it('answers only a flush signed for it with this deploy’s token', async () => {
    const runId = await slow.start()
    await until(() => (last(runId)?.status === 'waiting' ? true : undefined))
    const body = JSON.stringify({ runId })

    expect((await slow.flush(body, {})).status).toBe(401)
    // A delivery's signature is not a flush's.
    const asDelivery = await signedHeaders(credentials, 'run-report', body)
    expect((await slow.flush(body, asDelivery)).status).toBe(401)
    const other = { key: credentials.key, secret: 'not-the-secret' }
    expect((await slow.flush(body, await signedHeaders(other, 'flush', body))).status).toBe(401)
    // Signed for one run, sent for another.
    const swapped = JSON.stringify({ runId: 'another-run' })
    expect(
      (await slow.flush(swapped, await signedHeaders(credentials, 'flush', body))).status,
    ).toBe(401)
    expect((await signedFlush('no-such-run')).status).toBe(404)

    const answered = await signedFlush(runId)
    expect(answered.status).toBe(200)
    expect(answered.run).toMatchObject({ status: 'waiting' })
  }, 60_000)

  it('takes the flush the app’s side sends, at the end of whatever path its URL has', async () => {
    const runId = await slow.start()
    await until(() => (last(runId)?.status === 'waiting' ? true : undefined))
    const called: string[] = []
    const toWorker = ((url: string, init?: RequestInit) => {
      called.push(url)
      return slow.mf.dispatchFetch(url, init as never)
    }) as unknown as typeof fetch
    const request = { url: 'https://orders.example.com/shop/', instanceId: runId, token: TOKEN }

    expect(await flushRun(request, toWorker)).toBe(true)
    expect(called).toEqual(['https://orders.example.com/shop/__awaitstep/flush'])
    // Another deploy's token signs nothing this Worker takes, and a run it never had is not there.
    const forged = `${credentials.key}.bm90LXRoZS1zZWNyZXQ`
    expect(await flushRun({ ...request, token: forged }, toWorker)).toBe(false)
    expect(await flushRun({ ...request, instanceId: 'no-such-run' }, toWorker)).toBe(false)
    // Never to an address a function call would not go to.
    expect(await flushRun({ ...request, url: 'http://127.0.0.1:8787' }, toWorker)).toBe(false)
    expect(called).toHaveLength(3)
  }, 60_000)

  it('learns from the platform that a sleeping run was terminated, when flushed', async () => {
    const runId = await slow.start()
    await until(() => (last(runId)?.status === 'waiting' ? true : undefined))
    const { WORKFLOW } = await slow.mf.getBindings<{ WORKFLOW: Workflow }>()
    await (await WORKFLOW.get(runId)).terminate()

    expect((await signedFlush(runId)).status).toBe(200)
    const ended = await until(() => {
      const delivery = last(runId)
      return delivery?.status === 'terminated' ? delivery : undefined
    })
    expect(ended).toMatchObject({ status: 'terminated', endedBy: 'platform' })
  }, 60_000)

  it('says a paused run is paused and a resumed one is going again, when flushed', async () => {
    const runId = await slow.start()
    await until(() => (last(runId)?.status === 'waiting' ? true : undefined))
    const { WORKFLOW } = await slow.mf.getBindings<{ WORKFLOW: Workflow }>()
    const instance = await WORKFLOW.get(runId)

    await instance.pause()
    expect((await signedFlush(runId)).status).toBe(200)
    await until(() => (last(runId)?.status === 'paused' ? true : undefined))

    await instance.resume()
    // A tracker takes one flush a second for a run.
    await new Promise((resolve) => setTimeout(resolve, 1_100))
    expect((await signedFlush(runId)).status).toBe(200)
    const resumed = await until(() => {
      const delivery = last(runId)
      return delivery && delivery.status !== 'paused' ? delivery : undefined
    })
    expect(['running', 'waiting']).toContain(resumed.status)
  }, 60_000)

  it('delivers every attempt of a step that retried, a wait for an event, and the error a run ended on', async () => {
    const runId = await failing.start()
    await until(() => {
      const wait = steps(runId).find((step) => step.kind === 'event')
      return wait?.status === 'waiting' ? wait : undefined
    }, 30_000)
    const flaky = steps(runId).find((step) => step.name === 'Flaky (flaky)')
    expect(flaky).toMatchObject({ status: 'complete', attempt: 3 })
    expect(flaky?.attempts.map((attempt) => attempt.error?.message ?? null)).toEqual([
      'not yet',
      'not yet',
      null,
    ])

    // The event goes in through the Worker's own send-event route.
    const sent = await failing.mf.dispatchFetch('http://worker/', {
      method: 'POST',
      body: JSON.stringify({ action: 'send-event', instanceId: runId, type: 'go' }),
    })
    expect(sent.status).toBe(200)

    // An errored end is held until the platform confirms it (a pause reaches the code as an error too).
    const end = await until(() => {
      const delivery = last(runId)
      return delivery?.status === 'errored' ? delivery : undefined
    }, 40_000)
    expect(end.error?.message).toContain('boom')
    const sentSteps = steps(runId)
    expect(sentSteps.find((step) => step.kind === 'event')?.status).toBe('complete')
    expect(sentSteps.find((step) => step.name === 'Boom (boom)')).toMatchObject({
      status: 'errored',
      error: { message: expect.stringContaining('boom') },
    })
    expect(sentSteps).toHaveLength(3)
  }, 90_000)

  it('delivers inline nodes as steps of their own kind, with how often each ran', async () => {
    const runId = await inline.start()
    await until(() => (last(runId)?.status === 'complete' ? true : undefined))
    const sent = steps(runId)
    expect(sent.map((step) => [step.name, step.kind, step.status]).sort()).toEqual([
      ['Charge (charge)', 'do', 'complete'],
      ['Check (check)', 'inline', 'complete'],
      ['Nap (nap)', 'sleep', 'complete'],
      ['Ship (ship)', 'do', 'complete'],
      ['Tidy (tidy)', 'inline', 'complete'],
    ])
    const tidy = sent.find((step) => step.name === 'Tidy (tidy)')!
    // Before the sleep, and again each time the platform ran the code from the top after it.
    expect(tidy.attempt).toBeGreaterThanOrEqual(1)
    expect(tidy.startedAt).not.toBeNull()
    expect(tidy.endedAt).not.toBeNull()
    expect(tidy.attempts).toEqual([])
    expect(reports.refused).toBe(0)
  }, 60_000)

  it('says which inline node a run failed in', async () => {
    const runId = await inlineFailing.start()
    const end = await until(() => {
      const delivery = last(runId)
      return delivery?.status === 'errored' ? delivery : undefined
    }, 40_000)
    expect(end.error?.message).toContain('inline boom')
    const sent = steps(runId)
    expect(sent.find((step) => step.name === 'Check (check)')).toMatchObject({
      kind: 'inline',
      status: 'errored',
      error: { message: expect.stringContaining('inline boom') },
    })
    expect(sent.find((step) => step.name === 'Tidy (tidy)')?.status).toBe('complete')
    expect(sent.find((step) => step.name === 'Ship (ship)')).toBeUndefined()
  }, 60_000)

  it('delivers a run that ended while the app was down, once the app is back', async () => {
    reports.down = true
    let runId: string
    try {
      runId = await quick.start()
      // Long enough for the run to end and for its tracker to have been turned away.
      await until(() => (reports.turnedAway > 0 ? true : undefined))
      await new Promise((resolve) => setTimeout(resolve, 3_000))
      expect(last(runId)).toBeUndefined()
    } finally {
      reports.down = false
    }
    const end = await until(() => {
      const delivery = last(runId)
      return delivery?.status === 'complete' ? delivery : undefined
    }, 60_000)
    expect(end.endedBy).toBe('workflow')
    expect(steps(runId)).toHaveLength(3)
    expect(steps(runId).every((step) => step.status === 'complete')).toBe(true)
  }, 120_000)
})
