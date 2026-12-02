import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { REPORT_TOKEN_VAR, REPORT_URL_VAR, type WorkflowIR } from '@awaitstep/ir'
import { generateWorkflowBundle } from '../../codegen/generate-workflow.js'
import { loadBundleModule } from './fixtures/run-bundle.js'
import { bundleTypeErrors } from './fixtures/type-check-bundle.js'

// Each test compiles a bundle with the TypeScript compiler: past vitest's 5s default on a busy runner.
vi.setConfig({ testTimeout: 30_000 })

const IR = {
  metadata: { name: 'orders', version: 1, createdAt: '', updatedAt: '' },
  nodes: [
    {
      id: 'entry',
      type: 'step',
      name: 'Entry',
      position: { x: 0, y: 0 },
      version: '1.0.0',
      provider: 'cloudflare',
      data: { code: 'return 1' },
    },
  ],
  edges: [],
  entryNodeId: 'entry',
} as unknown as WorkflowIR

const URL = 'https://api.example.com/api/run-reports'
const ENV = { [REPORT_URL_VAR]: URL, [REPORT_TOKEN_VAR]: 'a-token' }
const OPTIONS = { reportRuns: true, envVarNames: [REPORT_URL_VAR, REPORT_TOKEN_VAR] }

type Run = (event: unknown, step: unknown) => Promise<unknown>

/** Runs the generated workflow's `run`, its one step doing `work`. */
function runWorkflow(work: () => Promise<unknown>, env: object = ENV, timestamp = new Date()) {
  const entry = loadBundleModule(generateWorkflowBundle(IR, OPTIONS), 'awaitstep/entry.ts')
  const Workflow = Object.values(entry).find(
    (value) => typeof value === 'function' && 'run' in (value.prototype ?? {}),
  ) as new () => { env: object; run: Run }
  const instance = new Workflow()
  instance.env = env
  return instance.run(
    { instanceId: 'order-42', payload: {}, timestamp },
    { do: () => work(), sleep: async () => {}, sleepUntil: async () => {} },
  )
}

describe('a workflow that reports its runs', () => {
  let sent: { url: string; init: RequestInit; body: { type: string; instanceId: string } }[]
  let answer: () => Promise<Response>

  beforeEach(() => {
    sent = []
    answer = async () => new Response(null, { status: 204 })
    vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
      sent.push({ url, init, body: JSON.parse(String(init.body)) })
      return answer()
    })
  })
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  const types = () => sent.map(({ body }) => body.type)

  it('says it started and that it is over, with its id, and nothing else', async () => {
    const result = await runWorkflow(async () => ({ secret: 'what a step returned' }))
    expect(sent.map(({ body }) => body)).toEqual([
      { type: 'start', instanceId: 'order-42' },
      { type: 'end', instanceId: 'order-42' },
    ])
    expect(sent[0]!.url).toBe(URL)
    expect(sent[0]!.init.headers).toMatchObject({ authorization: 'Bearer a-token' })
    expect(sent[0]!.init.redirect).toBe('manual')
    expect(result).toEqual(await runWorkflow(async () => ({ secret: 'what a step returned' }), {}))
  })

  it('says so of a run that fails, and fails as it did', async () => {
    const work = () => Promise.reject(new Error('the step’s own'))
    await expect(runWorkflow(work)).rejects.toThrow('the step’s own')
    expect(types()).toEqual(['start', 'end'])
  })

  it.each([
    ['is down', () => Promise.reject(new TypeError('fetch failed'))],
    ['refuses', async () => new Response('no', { status: 500 })],
  ])('finishes as it would when what it reports to %s', async (_what, how) => {
    answer = how
    const result = await runWorkflow(async () => 1)
    expect(sent).toHaveLength(2)
    expect(result).toEqual(await runWorkflow(async () => 1, {}))
  })

  it('doesn’t wait for its start to be heard before it works', async () => {
    answer = () => new Promise(() => {})
    let worked = false
    void runWorkflow(async () => (worked = true))
    await vi.waitFor(() => expect(worked).toBe(true))
  })

  it('gives a report that is never answered two seconds, and finishes', async () => {
    const asked = AbortSignal.timeout.bind(AbortSignal)
    const timeout = vi.spyOn(AbortSignal, 'timeout').mockImplementation((ms) => asked(ms / 100))
    vi.stubGlobal(
      'fetch',
      (_url: string, { signal }: { signal: AbortSignal }) =>
        new Promise((_resolve, reject) => {
          signal.addEventListener('abort', () => reject(signal.reason))
        }),
    )
    await runWorkflow(async () => 1)
    expect(timeout.mock.calls).toEqual([[2_000], [2_000]])
    timeout.mockRestore()
  })

  it('doesn’t say it started again when it is replayed much later', async () => {
    await runWorkflow(async () => 1, ENV, new Date(Date.now() - 60 * 60_000))
    expect(types()).toEqual(['end'])
  })

  it.each([
    ['address', { [REPORT_TOKEN_VAR]: 'a-token' }],
    ['token', { [REPORT_URL_VAR]: URL }],
  ])('says nothing with no %s', async (_what, env) => {
    await runWorkflow(async () => 1, env)
    expect(sent).toEqual([])
  })

  it('type-checks, and holds neither address nor token', () => {
    const bundle = generateWorkflowBundle(IR, OPTIONS)
    // The entry's Workers types aren't here: only what the report adds is asked about.
    const errors = (of: typeof bundle) => new Set(bundleTypeErrors(of, 'awaitstep/entry.ts'))
    expect(errors(bundle)).toEqual(errors(generateWorkflowBundle(IR)))
    expect(JSON.stringify(bundle)).not.toContain('a-token')
    expect(JSON.stringify(bundle)).not.toContain(URL)
  })

  it('is as it was when it reports nothing', () => {
    const plain = JSON.stringify(generateWorkflowBundle(IR))
    expect(plain).not.toContain('awaitstepReport')
    expect(plain).not.toContain('AWAITSTEP_REPORT')
  })
})
