import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { mkdtemp, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { Miniflare } from 'miniflare'
import type { ScriptIR } from '@awaitstep/ir'
import {
  CALL_REPORT_KIND,
  CALL_TICKET_HEADER,
  checkCallReport,
  REPORT_KIND_HEADER,
  verifiedKey,
  type CallReport,
} from '@awaitstep/sdk'
import { generateScriptBundle } from '../codegen/generate.js'
import { NodeWranglerDeployer } from '../deploy/node-deployer.js'

/**
 * A function that reports its own calls, built by real wrangler from the code a deploy generates and run
 * by the Workers runtime: what it sends is read as the app reads it.
 */

const ir: ScriptIR = {
  kind: 'script',
  metadata: { name: 'digest', version: 1, createdAt: '2026-01-01T00:00:00Z', updatedAt: '2026-01-01T00:00:00Z' }, // prettier-ignore
  nodes: [
    { id: 'count', type: 'step', name: 'count', position: { x: 0, y: 0 }, version: '1.0.0', provider: 'cloudflare', data: { code: 'return { sent: 3 };', export: true } }, // prettier-ignore
  ],
  edges: [],
  entryNodeId: 'count',
}

const REPORT_URL = 'https://app.test/api/run-reports'

interface Sent {
  url: string
  headers: Headers
  body: string
}

/** A function built and run as a deploy runs it, with what it sends the app caught. */
async function deployedFunction(
  of: ScriptIR,
  options: Parameters<typeof generateScriptBundle>[1],
  cronTriggers: string[] = [],
) {
  const workRoot = await mkdtemp(join(tmpdir(), 'awaitstep-reporter-build-'))
  const sent: Sent[] = []
  const bundle = generateScriptBundle(of, { reportRuns: true, ...options })
  const build = await new NodeWranglerDeployer({ workRoot }).build(bundle, {
    kind: 'script',
    workflowId: 'digest',
    workflowName: 'Digest',
    compatibilityDate: '2026-01-01',
    cronTriggers,
  })
  const config = build.wranglerConfig as { compatibility_flags?: string[] }
  const mf = new Miniflare({
    modules: build.modules.map((module) => ({
      type: 'ESModule' as const,
      path: module.name,
      contents: new TextDecoder().decode(module.content),
    })),
    compatibilityDate: '2026-01-01',
    compatibilityFlags: config.compatibility_flags ?? [],
    bindings: { AWAITSTEP_REPORT_URL: REPORT_URL, AWAITSTEP_REPORT_TOKEN: 'claims.secret' },
    outboundService: async (request: Request) => {
      sent.push({ url: request.url, headers: new Headers(request.headers), body: await request.text() }) // prettier-ignore
      return new Response('{"ok":true}', { status: 202 })
    },
  })
  return {
    mf,
    sent,
    /** The next report the function sends, as the app takes it. */
    async nextReport(): Promise<{ report: CallReport; request: Sent }> {
      for (let waited = 0; sent.length === 0 && waited < 10_000; waited += 25) {
        await new Promise((resolve) => setTimeout(resolve, 25))
      }
      const request = sent.shift()
      if (!request) throw new Error('No report was sent')
      const report = checkCallReport(JSON.parse(request.body), Date.now())
      if (!report) throw new Error(`Not a report the app takes: ${request.body}`)
      return { report, request }
    },
    async stop() {
      await mf.dispose()
      await rm(workRoot, { recursive: true, force: true })
    },
  }
}

type Deployed = Awaited<ReturnType<typeof deployedFunction>>

describe('a deployed function that reports its own calls', () => {
  let deployed: Deployed
  let mf: Miniflare
  let sent: Sent[]
  const nextReport = () => deployed.nextReport()

  beforeAll(async () => {
    deployed = await deployedFunction(
      ir,
      { schedules: [{ cron: '0 8 * * *', timezone: 'UTC', params: { region: 'eu' } }] },
      ['0 8 * * *'],
    )
    ;({ mf, sent } = deployed)
  }, 180_000)

  afterAll(() => deployed?.stop())

  it('answers a request to its URL and reports it, signed with its deploy’s token', async () => {
    const response = await mf.dispatchFetch('https://fn.test/', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: '{"city":"paris"}',
    })
    expect(await response.json()).toEqual({ count: { sent: 3 } })
    const { report, request } = await nextReport()
    expect(report).toMatchObject({
      ticket: null,
      trigger: 'direct',
      params: '{"city":"paris"}',
      responseStatus: 200,
      output: '{"count":{"sent":3}}',
      error: null,
    })
    expect(request.url).toBe(REPORT_URL)
    expect(request.headers.get(REPORT_KIND_HEADER)).toBe(CALL_REPORT_KIND)
    const signedBy = await verifiedKey(() => 'secret', (name) => request.headers.get(name), 'call-report', request.body) // prettier-ignore
    expect(signedBy).toBe('claims')
  }, 60_000)

  it('hands back what a call carried as the app’s ticket', async () => {
    const response = await mf.dispatchFetch('https://fn.test/', {
      method: 'POST',
      headers: { 'content-type': 'application/json', [CALL_TICKET_HEADER]: 'a.ticket' },
      body: '{}',
    })
    expect(await response.json()).toEqual({ count: { sent: 3 } })
    expect((await nextReport()).report).toMatchObject({ ticket: 'a.ticket', responseStatus: 200 })
  }, 60_000)

  it('reports a schedule’s run once, as the schedule’s', async () => {
    const worker = await mf.getWorker()
    await worker.scheduled({ cron: '0 8 * * *' })
    expect((await nextReport()).report).toMatchObject({
      trigger: 'schedule',
      params: '{"region":"eu"}',
      responseStatus: 200,
      output: '{"count":{"sent":3}}',
    })
    // The schedule called the function's own handler: that call is not reported a second time.
    await new Promise((resolve) => setTimeout(resolve, 500))
    expect(sent).toEqual([])
  }, 60_000)
})
