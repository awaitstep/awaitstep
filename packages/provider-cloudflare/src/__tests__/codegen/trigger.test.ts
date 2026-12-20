import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { ScriptIR, WorkflowIR, WorkflowTrigger } from '@awaitstep/ir'
import {
  INPUTS_MODULE_PATH,
  TRIGGER_MODULE_PATH,
  generateUniversalFunctionBundle,
  generateUniversalWorkflowBundle,
  triggerFetchScaffold,
  triggerScheduledScaffold,
} from '@awaitstep/codegen'
import { generateWorkflowBundle } from '../../codegen/generate-workflow.js'
import { generateScriptBundle } from '../../codegen/generate-script.js'
import { CloudflareWorkflowsAdapter } from '../../adapter.js'
import { loadBundleModule } from './fixtures/run-bundle.js'
import { bundleTypeErrors } from './fixtures/type-check-bundle.js'

// Each test compiles a bundle with the TypeScript compiler: past vitest's 5s default on a busy runner.
vi.setConfig({ testTimeout: 30_000 })

type Fetch = (request: Request, env: unknown, ctx?: unknown) => Promise<Response>

const signup: WorkflowTrigger = {
  inputs: [
    { name: 'email', type: 'string', format: 'email' },
    { name: 'count', type: 'integer', min: 1, required: false, default: 1 },
  ],
  http: { method: 'POST' },
}

function workflow(
  trigger: WorkflowTrigger | undefined,
  files?: Array<{ path: string; source: string }>,
): WorkflowIR {
  return {
    metadata: { name: 'signup', version: 1, createdAt: '', updatedAt: '' },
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
    ...(trigger && { trigger }),
    ...(files && { runtime: { files } }),
  } as WorkflowIR
}

function entryFetch(ir: WorkflowIR): Fetch {
  const entry = loadBundleModule(generateWorkflowBundle(ir), 'awaitstep/entry.ts')
  return (entry.default as { fetch: Fetch }).fetch
}

function binding() {
  let n = 0
  return {
    create: vi.fn(async (options: { id?: string; params?: unknown }) => ({
      id: options.id ?? `cf-${++n}`,
    })),
    get: vi.fn(async (id: string) =>
      id === 'known' ? { status: async () => ({ status: 'running' }) } : null,
    ),
  }
}

const ctx = { waitUntil: () => undefined }

function call(method: string, body?: unknown, query = ''): Request {
  return new Request(`https://wf.example.com/${query}`, {
    method,
    ...(body !== undefined && {
      headers: { 'content-type': 'application/json' },
      body: typeof body === 'string' ? body : JSON.stringify(body),
    }),
  })
}

describe('the Trigger node HTTP entry', () => {
  it('starts a run with checked, defaulted inputs and answers 202 with its id', async () => {
    const WORKFLOW = binding()
    const response = await entryFetch(workflow(signup))(
      call('POST', { email: 'a@b.co' }),
      { WORKFLOW },
      ctx,
    )
    expect(response.status).toBe(202)
    expect(await response.json()).toEqual({ instanceId: 'cf-1' })
    expect(WORKFLOW.create.mock.calls[0]![0].params).toEqual({ email: 'a@b.co', count: 1 })
  })

  it.each([
    [
      'inputs that break their rules',
      call('POST', { email: 'nope', count: 0 }),
      422,
      ['email', 'count'],
    ],
    ['a body that is not JSON', call('POST', '{nope'), 400, undefined],
    ['another method', call('PUT', { email: 'a@b.co' }), 405, undefined],
  ])('refuses %s and starts nothing', async (_name, request, status, fields) => {
    const WORKFLOW = binding()
    const response = await entryFetch(workflow(signup))(request, { WORKFLOW }, ctx)
    expect(response.status).toBe(status)
    const body = (await response.json()) as { error: string; fields?: { path: string }[] }
    expect(body.error).toEqual(expect.any(String))
    if (fields) expect(body.fields!.map((field) => field.path)).toEqual(fields)
    if (status === 405) expect(response.headers.get('Allow')).toBe('POST')
    expect(WORKFLOW.create).not.toHaveBeenCalled()
  })

  it('keeps the instance id a caller names, and the one AwaitStep sends, though inputs drop other keys', async () => {
    const WORKFLOW = binding()
    const fetch = entryFetch(workflow(signup))
    await fetch(call('POST', { email: 'a@b.co', instanceId: 'mine' }), { WORKFLOW }, ctx)
    expect(WORKFLOW.create.mock.calls[0]![0]).toMatchObject({
      id: 'mine',
      params: { email: 'a@b.co', count: 1 },
    })
    const fromAwaitStep = new Request('https://wf.example.com/', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-awaitstep-instance-id': 'run-abc' },
      body: JSON.stringify({ email: 'a@b.co' }),
    })
    const answer = await fetch(fromAwaitStep, { WORKFLOW }, ctx)
    expect(await answer.json()).toEqual({ instanceId: 'run-abc' })
  })

  it('refuses an instance id AwaitStep would not take, starting nothing', async () => {
    const WORKFLOW = binding()
    const response = await entryFetch(workflow(signup))(
      call('POST', { email: 'a@b.co', instanceId: '-bad id' }),
      { WORKFLOW },
      ctx,
    )
    expect(response.status).toBe(422)
    expect(WORKFLOW.create).not.toHaveBeenCalled()
  })

  it('reads a query key named like an object property as a plain value', async () => {
    const WORKFLOW = binding()
    const trigger: WorkflowTrigger = {
      inputs: [{ name: 'length', type: 'integer', required: false }],
      http: { method: 'GET' },
    }
    const fetch = entryFetch(workflow(trigger))
    const response = await fetch(
      call('GET', undefined, '?__proto__=a&__proto__=b'),
      { WORKFLOW },
      ctx,
    )
    expect(response.status).toBe(202)
    expect(WORKFLOW.create.mock.calls[0]![0].params).toEqual({})
  })

  it('reads a GET trigger from the query string, as typed values', async () => {
    const WORKFLOW = binding()
    const trigger: WorkflowTrigger = {
      inputs: [{ name: 'limit', type: 'integer' }],
      http: { method: 'GET' },
    }
    const fetch = entryFetch(workflow(trigger))
    expect((await fetch(call('GET', undefined, '?limit=5'), { WORKFLOW }, ctx)).status).toBe(202)
    expect(WORKFLOW.create.mock.calls[0]![0].params).toEqual({ limit: 5 })
    expect((await fetch(call('GET', undefined, '?limit=x'), { WORKFLOW }, ctx)).status).toBe(422)
  })

  it('answers a status check on a POST trigger, and reads ?instanceId= as an input on a GET one', async () => {
    const WORKFLOW = binding()
    const status = await entryFetch(workflow(signup))(
      call('GET', undefined, '?instanceId=known'),
      { WORKFLOW },
      ctx,
    )
    expect(await status.json()).toEqual({ status: 'running' })
    const getTrigger: WorkflowTrigger = { inputs: [], http: { method: 'GET' } }
    const started = await entryFetch(workflow(getTrigger))(
      call('GET', undefined, '?instanceId=known'),
      { WORKFLOW },
      ctx,
    )
    expect(started.status).toBe(202)
  })

  it('answers 404 to everything when HTTP is off', async () => {
    const WORKFLOW = binding()
    const response = await entryFetch(workflow({ inputs: [], schedules: ['0 9 * * *'] }))(
      call('POST', {}),
      { WORKFLOW },
      ctx,
    )
    expect(response.status).toBe(404)
    expect(await response.json()).toEqual({ error: 'This workflow has no HTTP trigger' })
    expect(WORKFLOW.create).not.toHaveBeenCalled()
  })

  it('leaves HTTP to handlers/fetch.ts, which keeps the node rules by calling the trigger', async () => {
    const ir = workflow(signup, [{ path: 'handlers/fetch.ts', source: triggerFetchScaffold() }])
    const bundle = generateWorkflowBundle(ir)
    expect(bundle.files.find((file) => file.path === 'awaitstep/entry.ts')!.source).toContain(
      'from "../handlers/fetch.js"',
    )
    const WORKFLOW = binding()
    const response = await entryFetch(ir)(call('POST', { email: 'nope' }), { WORKFLOW }, ctx)
    expect(response.status).toBe(422)
  })

  it('adds no trigger modules to a workflow without a trigger', () => {
    const paths = generateWorkflowBundle(workflow(undefined)).files.map((file) => file.path)
    expect(paths).not.toContain(TRIGGER_MODULE_PATH)
    expect(paths).not.toContain(INPUTS_MODULE_PATH)
  })

  it('runs a function with its inputs and answers with its outputs', async () => {
    const script = { ...workflow(signup), kind: 'script' } as unknown as ScriptIR
    const entry = loadBundleModule(generateScriptBundle(script), 'awaitstep/entry.ts')
    const fetch = (entry.default as { fetch: Fetch }).fetch
    const ok = await fetch(call('POST', { email: 'a@b.co' }), {}, ctx)
    expect(ok.status).toBe(200)
    const bad = await fetch(call('POST', {}), {}, ctx)
    expect(bad.status).toBe(422)
  })
})

describe('where the Trigger node answers', () => {
  // A browser asks for /favicon.ico after the page: that started a second run.
  it.each(['favicon.ico', 'hooks/crm'])(
    'finds nothing at /%s, and starts nothing',
    async (path) => {
      const WORKFLOW = binding()
      const request = new Request(`https://wf.example.com/${path}`, { method: 'POST', body: '{}' })
      const response = await entryFetch(workflow(signup))(request, { WORKFLOW }, ctx)
      expect(response.status).toBe(404)
      expect(WORKFLOW.create).not.toHaveBeenCalled()
    },
  )

  it('answers at the root of a route the deploy is mounted under, and at no path beneath it', async () => {
    const bundle = generateWorkflowBundle(workflow(signup), { triggerRoots: ['/v1/'] })
    const fetch = (loadBundleModule(bundle, 'awaitstep/entry.ts').default as { fetch: Fetch }).fetch
    const at = (path: string) =>
      fetch(
        new Request(`https://acme.com${path}`, { method: 'POST', body: '{"email":"a@b.co"}' }),
        { WORKFLOW: binding() },
        ctx,
      ).then((response) => response.status)
    expect(await Promise.all(['/', '/v1/', '/v1', '/v1/?x=1'].map(at))).toEqual([
      202, 202, 202, 202,
    ])
    expect(await Promise.all(['/v1/hooks', '/v2', '/v10'].map(at))).toEqual([404, 404, 404])
  })

  it('answers at the roots a deploy’s routes and its deployer give, for a workflow and a function', async () => {
    // `hostTracksRuns`: the bundle carries no tracker class, which this loader has no platform to run.
    const adapter = new CloudflareWorkflowsAdapter({ hostTracksRuns: true, triggerRoots: ['/fn/abc', 'not-a-path'] }) // prettier-ignore
    const routed = { options: { deploymentConfig: { routes: [{ pattern: 'acme.com/v1/*', zoneName: 'acme.com' }] } } } // prettier-ignore
    const script = { ...workflow(signup), kind: 'script' } as unknown as ScriptIR
    for (const ir of [workflow(signup), script]) {
      const fetch = (loadBundleModule(adapter.generate(ir, routed), 'awaitstep/entry.ts').default as { fetch: Fetch }).fetch // prettier-ignore
      const at = (path: string) =>
        fetch(
          new Request(`https://acme.com${path}`, { method: 'POST', body: '{"email":"a@b.co"}' }),
          { WORKFLOW: binding() },
          ctx,
        ).then((response) => response.status)
      const taken = ir === script ? 200 : 202
      expect(await Promise.all(['/', '/v1/', '/fn/abc'].map(at))).toEqual([taken, taken, taken])
      expect(await Promise.all(['/v2', '/fn', '/not-a-path'].map(at))).toEqual([404, 404, 404])
    }
    // Settings from before the deployment config name one route, which a deploy still mounts it under.
    const older = { options: { deployConfig: { route: { pattern: 'acme.com/old/*', zoneName: 'acme.com' } } } } // prettier-ignore
    const trigger = adapter.generate(workflow(signup), older).files.find((file) => file.path === TRIGGER_MODULE_PATH)! // prettier-ignore
    expect(trigger.source).toContain('"/old"')
  })

  const get: WorkflowTrigger = { inputs: [], http: { method: 'GET' } }
  it.each([
    ['the Trigger node’s own entry', get, undefined, [404, 405, 200], [200]],
    ['a handlers/fetch.ts that calls the trigger', get, [{ path: 'handlers/fetch.ts', source: triggerFetchScaffold() }], [404, 405, 200], [200]], // prettier-ignore
    ['HTTP off', { inputs: [], schedules: ['0 9 * * *'] }, undefined, [404, 404, 404], []],
  ] as const)(
    'has a function that reports its runs report none for what the trigger turned away: %s',
    async (_, trigger, files, answers, reported) => {
      const script = { ...workflow(trigger, files as never), kind: 'script' }
      const bundle = generateScriptBundle(script as unknown as ScriptIR, { reportRuns: true })
      const fetch = (loadBundleModule(bundle, 'awaitstep/entry.ts').default as { fetch: Fetch })
        .fetch
      const reports: string[] = []
      vi.stubGlobal('fetch', async (_url: unknown, init: { body: string }) => {
        reports.push(init.body)
        return new Response('{"ok":true}', { status: 202 })
      })
      const background: Promise<unknown>[] = []
      const env = { AWAITSTEP_REPORT_URL: 'https://app.test/api/run-reports', AWAITSTEP_REPORT_TOKEN: 'claims.secret' } // prettier-ignore
      const answer = (path: string, method: string) =>
        fetch(new Request(`https://fn.example.com${path}`, { method }), env, {
          waitUntil: (promise: Promise<unknown>) => background.push(promise),
        }).then((response) => response.status)
      try {
        const got = [await answer('/favicon.ico', 'GET'), await answer('/', 'POST'), await answer('/', 'GET')] // prettier-ignore
        expect(got).toEqual(answers)
        await Promise.all(background)
        expect(reports.map((body) => JSON.parse(body).responseStatus)).toEqual(reported)
      } finally {
        vi.unstubAllGlobals()
      }
    },
  )
})

describe('the built-in send-event route beside the Trigger node', () => {
  function waitingWorkflow(trigger: WorkflowTrigger): WorkflowIR {
    const base = workflow(trigger)
    return {
      ...base,
      nodes: [
        ...base.nodes,
        {
          id: 'wait',
          type: 'wait_for_event',
          name: 'Wait',
          position: { x: 0, y: 0 },
          version: '1.0.0',
          provider: 'cloudflare',
          data: { eventType: 'sunny', timeout: '30 seconds' },
        },
      ],
      edges: [{ id: 'e1', source: 'entry', target: 'wait' }],
    } as WorkflowIR
  }

  function waitingBinding() {
    const sendEvent = vi.fn(async () => undefined)
    return {
      sendEvent,
      WORKFLOW: { ...binding(), get: vi.fn(async () => ({ sendEvent })) },
    }
  }

  const event = { action: 'send-event', instanceId: 'run-1', type: 'sunny', payload: { ok: 1 } }

  it.each([
    ['a GET trigger', { inputs: [], http: { method: 'GET' } }],
    ['HTTP off', { inputs: [], schedules: ['0 9 * * *'] }],
  ] as [string, WorkflowTrigger][])('takes a POST send-event with %s', async (_name, trigger) => {
    const { WORKFLOW, sendEvent } = waitingBinding()
    const response = await entryFetch(waitingWorkflow(trigger))(
      call('POST', event),
      { WORKFLOW },
      ctx,
    )
    expect(response.status).toBe(200)
    expect(sendEvent).toHaveBeenCalledTimes(1)
    expect(WORKFLOW.create).not.toHaveBeenCalled()
  })

  it('hands any other method to the trigger, never to send-event', async () => {
    const { WORKFLOW, sendEvent } = waitingBinding()
    const fetch = entryFetch(waitingWorkflow({ inputs: [], schedules: ['0 9 * * *'] }))
    const response = await fetch(
      call('GET', undefined, '?action=send-event&instanceId=run-1&type=sunny'),
      { WORKFLOW },
      ctx,
    )
    expect(response.status).toBe(404)
    expect(sendEvent).not.toHaveBeenCalled()
  })
})

describe('the Trigger node’s schedules', () => {
  const at9 = { cron: '0 9 * * *', scheduledTime: Date.UTC(2026, 0, 5, 9) }

  it.each([
    ['HTTP off', { inputs: [], schedules: ['0 9 * * *'] }],
    ['a GET trigger', { inputs: [], http: { method: 'GET' }, schedules: ['0 9 * * *'] }],
  ] as [string, WorkflowTrigger][])(
    'run a function with %s, past its HTTP settings',
    async (_name, trigger) => {
      const script = { ...workflow(trigger), kind: 'script' } as unknown as ScriptIR
      const bundle = generateScriptBundle(script, {
        schedules: [{ cron: '0 9 * * *', timezone: 'UTC' }],
      })
      const entry = loadBundleModule(bundle, 'awaitstep/entry.ts')
      const handlers = entry.default as {
        scheduled: (c: unknown, e: unknown, x: unknown) => Promise<unknown>
      }
      // What the run returned comes back, for a test session to show; the platform ignores it.
      await expect(handlers.scheduled(at9, {}, ctx)).resolves.toMatchObject([
        { schedule: 'UTC 0 9 * * *' },
      ])
    },
  )

  it('starts a workflow with the schedule’s params checked and defaulted, as HTTP would', async () => {
    const WORKFLOW = binding()
    const bundle = generateWorkflowBundle(workflow({ ...signup, schedules: [] }), {
      schedules: [{ cron: '0 9 * * *', timezone: 'UTC', params: { email: 'a@b.co', extra: 1 } }],
    })
    const entry = loadBundleModule(bundle, 'awaitstep/entry.ts')
    const handlers = entry.default as {
      scheduled: (c: unknown, e: unknown, x: unknown) => Promise<unknown>
    }
    const runs = await handlers.scheduled(at9, { WORKFLOW }, ctx)
    expect(WORKFLOW.create.mock.calls[0]![0].params).toEqual({ email: 'a@b.co', count: 1 })
    // The run it started, named as a trigger's answer names it.
    expect(runs).toEqual([
      { schedule: 'UTC 0 9 * * *', result: { instanceId: expect.any(String) } },
    ])
  })

  it('runs through the seeded handlers/scheduled.ts, with the same checks', async () => {
    const WORKFLOW = binding()
    const ir = workflow({ ...signup, schedules: [] }, [
      { path: 'handlers/scheduled.ts', source: triggerScheduledScaffold() },
    ])
    const bundle = generateWorkflowBundle(ir, {
      schedules: [{ cron: '0 9 * * *', timezone: 'UTC', params: { email: 'a@b.co', extra: 1 } }],
    })
    expect(bundle.files.find((file) => file.path === 'awaitstep/entry.ts')!.source).toContain(
      'from "../handlers/scheduled.js"',
    )
    const entry = loadBundleModule(bundle, 'awaitstep/entry.ts')
    const handlers = entry.default as {
      scheduled: (c: unknown, e: unknown, x: unknown) => Promise<unknown>
    }
    const runs = await handlers.scheduled(at9, { WORKFLOW }, ctx)
    expect(WORKFLOW.create.mock.calls[0]![0].params).toEqual({ email: 'a@b.co', count: 1 })
    // The seeded handler hands back the run it started, for a test session to show.
    expect(runs).toEqual([
      { schedule: 'UTC 0 9 * * *', result: { instanceId: expect.any(String) } },
    ])
  })
})

describe('a function’s own fetch handler on a schedule', () => {
  /** A function with no Trigger node whose fetch answers with `body`, as `type`. */
  function answering(body: string) {
    const script = {
      ...workflow(undefined, [
        {
          path: 'handlers/fetch.ts',
          source: `export default async function () {\n  ${body}\n}\n`,
        },
      ]),
      kind: 'script',
    } as unknown as ScriptIR
    const bundle = generateScriptBundle(script, {
      schedules: [{ cron: '0 9 * * *', timezone: 'UTC' }],
    })
    const entry = loadBundleModule(bundle, 'awaitstep/entry.ts')
    return entry.default as { scheduled: (c: unknown, e: unknown, x: unknown) => Promise<unknown> }
  }
  const at9 = { cron: '0 9 * * *', scheduledTime: Date.UTC(2026, 0, 5, 9) }

  it('hands the test session the answer unread: a deployed run never waits on its body', async () => {
    const endless = answering(
      'return new Response(new ReadableStream({ pull(c) { globalThis.__pulled = (globalThis.__pulled ?? 0) + 1; c.enqueue(new Uint8Array(1)) } }), { headers: { "content-type": "text/plain" } })',
    )
    const runs = (await endless.scheduled(at9, {}, ctx)) as { schedule: string; result: unknown }[]
    const pulled = (globalThis as { __pulled?: number }).__pulled ?? 0
    expect(runs[0]!.schedule).toBe('UTC 0 9 * * *')
    expect(runs[0]!.result).toBeInstanceOf(Response)
    expect((runs[0]!.result as Response).bodyUsed).toBe(false)
    // The stream fills its queue once at most; nothing reads it.
    expect(pulled).toBeLessThanOrEqual(1)
  })
})

describe('the Trigger node in the Code view', () => {
  it('types the generated module and a handler wrapping it, with no zod in sight', () => {
    const ir = workflow(signup, [{ path: 'handlers/fetch.ts', source: triggerFetchScaffold() }])
    const shown = generateUniversalWorkflowBundle(ir)
    const trigger = shown.files.find((file) => file.path === TRIGGER_MODULE_PATH)!.source
    const inputs = shown.files.find((file) => file.path === INPUTS_MODULE_PATH)!.source
    expect(trigger).toContain('export type Inputs = {\n  email: string;\n  count: number;\n}')
    expect(`${trigger}\n${inputs}`).not.toMatch(/zod/)
    const deployed = generateWorkflowBundle(ir)
    expect(bundleTypeErrors(deployed, TRIGGER_MODULE_PATH, { strict: true })).toEqual([])
    expect(bundleTypeErrors(deployed, 'handlers/fetch.ts', { strict: true })).toEqual([])
  })

  it.each([
    ['strict', true],
    ['not strict, as the editor runs unless tsconfig.json says so', false],
  ])('types the generated module %s, for a workflow and a function', (_name, strict) => {
    const ir = workflow(signup, [{ path: 'handlers/fetch.ts', source: triggerFetchScaffold() }])
    const script = { ...workflow(signup), kind: 'script' } as unknown as ScriptIR
    // A workflow's provider module is the deployed one's; a function's env module is the Code view's.
    const seeded = workflow(signup, [
      { path: 'handlers/scheduled.ts', source: triggerScheduledScaffold() },
    ])
    const deployed = generateWorkflowBundle(seeded, {
      schedules: [{ cron: '0 9 * * *', timezone: 'UTC' }],
    })
    const shown = [generateWorkflowBundle(ir), generateUniversalFunctionBundle(script), deployed]
    for (const bundle of shown) {
      expect(bundleTypeErrors(bundle, TRIGGER_MODULE_PATH, { strict })).toEqual([])
    }
    // The seeded schedule handler, which hands back the run it started.
    expect(bundleTypeErrors(deployed, 'handlers/scheduled.ts', { strict })).toEqual([])
  })
})

describe('every run of a workflow with a Trigger node', () => {
  /** Runs the generated workflow class on `payload` and returns what its step saw as the payload. */
  let steps: string[] = []
  beforeEach(() => {
    steps = []
  })

  async function payloadSeen(trigger: WorkflowTrigger | undefined, payload: unknown) {
    const ir = workflow(trigger)
    ir.nodes[0]!.data = { code: 'env.seen.push(event.payload)' }
    const entry = loadBundleModule(generateWorkflowBundle(ir), 'awaitstep/entry.ts')
    const Workflow = entry.Signup as new () => {
      env: unknown
      run(event: unknown, step: unknown): Promise<unknown>
    }
    const seen: unknown[] = []
    const instance = new Workflow()
    instance.env = { seen }
    const step = {
      do: vi.fn((_name: string, ...args: unknown[]) =>
        (args.at(-1) as (ctx: { attempt: number }) => Promise<unknown>)({ attempt: 1 }),
      ),
    }
    await instance.run({ payload, timestamp: new Date(0), instanceId: 'run-1' }, step)
    steps.push(...step.do.mock.calls.map((args) => args[0]))
    return seen[0]
  }

  // A Call Workflow node, or `env.WORKFLOW.create` in a handler, starts the run past the HTTP check.
  it('gets its payload checked and defaulted however it was started, in a step of its own that replays reuse', async () => {
    expect(await payloadSeen(signup, { email: 'a@b.co', extra: true })).toEqual({
      email: 'a@b.co',
      count: 1,
    })
    expect(steps[0]).toBe('Check inputs')
  })

  it('lists the first few problems of a payload that breaks many rules', async () => {
    const tags: WorkflowTrigger = {
      inputs: [{ name: 'tags', type: 'array', items: { type: 'integer' } }],
      http: { method: 'POST' },
    }
    await expect(
      payloadSeen(tags, { tags: Array.from({ length: 40 }, () => 'x') }),
    ).rejects.toThrow(
      /^The inputs are not valid \(tags\.0: [^;]+; tags\.1: [^;]+; tags\.2: [^;]+; tags\.3: [^;]+; tags\.4: [^;]+; and 35 more\)$/,
    )
  })

  it('fails before its first step on a payload that breaks the inputs', async () => {
    await expect(payloadSeen(signup, { count: 0 })).rejects.toThrow(
      /^The inputs are not valid \(email: Required; count: /,
    )
  })

  it('takes a run started over a GET request as it was started', async () => {
    const byQuery: WorkflowTrigger = { ...signup, http: { method: 'GET' } }
    const WORKFLOW = binding()
    const started = await entryFetch(workflow(byQuery))(
      call('GET', undefined, '?email=a@b.co&count=3'),
      { WORKFLOW },
      ctx,
    )
    expect(started.status).toBe(202)
    const { params } = WORKFLOW.create.mock.calls[0]![0]
    expect(await payloadSeen(byQuery, params)).toEqual({ email: 'a@b.co', count: 3 })
  })

  it('takes any payload without a Trigger node, and checks nothing', async () => {
    expect(await payloadSeen(undefined, { anything: 1 })).toEqual({ anything: 1 })
    expect(steps).not.toContain('Check inputs')
  })
})
