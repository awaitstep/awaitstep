import { hiddenHosts } from '../../test-sessions/hidden-text.js'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { tmpdir } from 'node:os'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { TEST_STEP_OUTPUT_LIMIT } from '@awaitstep/codegen'
import {
  MAX_MARKER_LINE,
  MAX_NAME,
  parseStepMarker,
  stepMarker,
  stepsFromLines,
} from '../../test-sessions/step-records.js'
import {
  TEST_ACTION_HEADER,
  TEST_LOG_PATH,
  TEST_LOG_SOURCE,
  TEST_TOKEN_HEADER,
  testEntrySource,
} from '../../test-sessions/test-entry.js'

/**
 * The generated entry, run in Node against a stand-in for the compiled workflow. The stand-in journals its
 * run as a generated workflow does (the real SDK's journal, with a sink like `trackerSink`), so what the
 * entry's printer is told is what a deployed run's tracker would be.
 */

const SECRET = 'hunter2-very-secret'
const QUOTED_SECRET = 'pa"ss\\word-long'
const token = 'a'.repeat(32)
const marker = stepMarker(token)
const SDK_URL = pathToFileURL(
  join(dirname(fileURLToPath(import.meta.url)), '../../../../sdk/dist/index.js'),
).href

/** The stand-in's workflow class: a copy of what a generated workflow's `run` does with the journal. */
const flowSource = (sdk: string) => `
import { RunJournal, journaledHost, journaledRun, createWorkflowContext } from ${JSON.stringify(sdk)};

// As \`trackerSink\` in run-tracker-object.ts.
function trackerSink(ns) {
  return {
    unmetered: ns?.unmetered === true,
    emit: async (run, events) => {
      if (ns) await ns.get(ns.idFromName(run.runId)).events(run, events);
    },
  };
}

function hostOf(step) {
  const refuse = async () => { throw new Error("not in this test"); };
  return {
    do: (name, config, fn) => (config ? step.do(name, config, fn) : step.do(name, fn)),
    sleep: (name, duration) => step.sleep(name, duration),
    sleepUntil: (name, at) => step.sleepUntil(name, at),
    waitForEvent: (name, options) => step.waitForEvent(name, options),
    startWorkflow: refuse,
    workflowStatus: refuse,
    getInstance: refuse,
    callScript: refuse,
  };
}

export class Flow {
  constructor(ctx, env) { this.ctx = ctx; this.env = env; }
  async run(event, step) {
    const journal = new RunJournal(
      trackerSink(this.env.AWAITSTEP_RUN_TRACKER),
      { workflow: "workflow", runId: event.instanceId, createdAt: new Date(event.timestamp).getTime() },
      (promise) => this.ctx.waitUntil(promise),
      globalThis.__journalOptions,
    );
    const flow = createWorkflowContext({ env: this.env, event, host: journaledHost(hostOf(step), journal) });
    return journaledRun(journal, async () => globalThis.__body(flow, step));
  }
}
`

const WORKER = `${flowSource(SDK_URL)}
export const other = 42;
export default {
  async fetch(request, env) { return Response.json({ unmetered: env.AWAITSTEP_RUN_TRACKER?.unmetered }); },
  async scheduled(controller, env) { return { unmetered: env.AWAITSTEP_RUN_TRACKER?.unmetered }; },
  async queue(batch, env) { return { unmetered: env.AWAITSTEP_RUN_TRACKER?.unmetered }; },
  async email() { return "email"; },
};
`

type Global = {
  __printed?: string[]
  __body?: unknown
  __journalOptions?: unknown
  __seen?: string[]
}
const g = globalThis as Global

let dir: string
// eslint-disable-next-line @typescript-eslint/no-explicit-any -- the generated module is untyped
let mod: any

beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), 'awaitstep-test-entry-'))
  await writeFile(join(dir, 'worker.js'), WORKER)
  // Stands in for the held `console.log`, so a test reads what the entry prints.
  await writeFile(
    join(dir, TEST_LOG_PATH),
    // The session's own helpers, with `log` read back by the test.
    TEST_LOG_SOURCE.replace(
      'export const log = console.log.bind(console);',
      'export const log = (text) => globalThis.__printed?.push(text);',
    ),
  )
  const source = testEntrySource({
    entry: 'worker.js',
    className: 'Flow',
    token,
    secretNames: ['API_TOKEN', 'SHORT'],
    databaseNames: ['HYPERDRIVE'],
    hiddenHosts: hiddenHosts({ HYPERDRIVE: 'postgres://app:pw@db.example.com/shop' }),
  })
  await writeFile(join(dir, 'entry.mjs'), source)
  await writeFile(join(dir, 'package.json'), '{"type":"module"}')
  mod = await import(pathToFileURL(join(dir, 'entry.mjs')).href)
})

afterAll(async () => {
  await rm(dir, { recursive: true, force: true })
})

/** A `step` that retries `do` the way the engine does, sleeping at once. */
function fakeStep(maxAttempts = 3) {
  return {
    async do(_name: string, ...rest: unknown[]) {
      const callback = rest.find((arg) => typeof arg === 'function') as (c: unknown) => unknown
      for (let attempt = 1; ; attempt++) {
        try {
          return await callback({ attempt })
        } catch (error) {
          if (attempt >= maxAttempts) throw error
        }
      }
    },
    async sleep() {},
    async sleepUntil() {},
    async waitForEvent(_name: string, options: { type: string }) {
      return { type: options.type, payload: { by: 'ada', token: SECRET } }
    },
  }
}

type Flow = {
  step: <T>(name: string, config: unknown, fn: () => Promise<T>) => Promise<T>
} & Record<string, (...args: never[]) => unknown>
interface Wanted {
  step: <T>(name: string, fn: (c: { attempt: number }) => Promise<T>) => Promise<T>
  sleep: (name: string, duration: string) => Promise<void>
  sleepUntil: (name: string, at: Date) => Promise<void>
  waitForEvent: (name: string, options: { type: string }) => Promise<unknown>
  mark: (name: string, what: 'start' | 'end') => void
  inline: <T>(name: string, fn: () => T | Promise<T>) => Promise<T>
}

async function run(
  body: (flow: Wanted) => Promise<unknown>,
  options: {
    instanceId?: string
    env?: Record<string, unknown>
    journal?: Record<string, unknown>
  } = {},
) {
  const printed: string[] = []
  g.__printed = printed
  g.__journalOptions = options.journal
  g.__body = (flow: Flow) => body(flow as unknown as Wanted)
  const instanceId = options.instanceId ?? 'i-1'
  const flow = new mod.Flow({ waitUntil() {} }, options.env ?? { API_TOKEN: SECRET, SHORT: 'abc' })
  let thrown: unknown
  try {
    await flow.run({ instanceId, payload: {}, timestamp: new Date() }, fakeStep())
  } catch (error) {
    thrown = error
  } finally {
    delete g.__printed
    delete g.__journalOptions
  }
  const events = printed.map((text) => parseStepMarker(text, marker)).filter((e) => e !== null)
  return { printed, events, thrown, steps: stepsFromLines(printed, marker, instanceId).steps }
}

describe('the test entry', () => {
  it('re-exports the workflow’s module, its other default handlers kept', async () => {
    expect(mod.other).toBe(42)
    expect(await mod.default.email()).toBe('email')
  })

  it.each(['fetch', 'scheduled', 'queue'])(
    'hands the printer, not the run tracker, to the wrapped %s handler',
    async (name) => {
      const env = { AWAITSTEP_RUN_TRACKER: { unmetered: false } }
      const out =
        name === 'fetch'
          ? await (await mod.default.fetch(new Request('http://x/'), env, {})).json()
          : await mod.default[name]({}, env, {})
      expect(out).toEqual({ unmetered: true })
    },
  )

  it('lists a step’s retries with their errors, then its output', async () => {
    let tries = 0
    const { steps } = await run((flow) =>
      flow.step(
        'Flaky',
        { retries: { limit: 3 } } as never,
        (async () => {
          tries += 1
          if (tries < 3) throw new Error(`try ${tries} with ${SECRET}`)
          return { ok: true }
        }) as never,
      ),
    )
    expect(steps).toHaveLength(1)
    expect(steps[0]).toMatchObject({
      name: 'Flaky',
      kind: 'do',
      status: 'complete',
      attemptCount: 3,
      output: { ok: true },
    })
    expect(steps[0]!.attempts!.map((a) => a.error?.message)).toEqual([
      'try 1 with [secret]',
      'try 2 with [secret]',
      undefined,
    ])
  })

  it('lists a step that gives up as errored, and rethrows', async () => {
    const { steps, thrown } = await run((flow) =>
      flow.step(
        'Broken',
        { retries: { limit: 0 } } as never,
        (async () => {
          throw new TypeError('nope')
        }) as never,
      ),
    )
    expect(steps[0]).toMatchObject({ name: 'Broken', status: 'errored', error: { name: 'TypeError', message: 'nope' } }) // prettier-ignore
    expect((thrown as Error).message).toBe('nope')
  })

  it('lists each occurrence of a name as its own step, with its sleeps and waits', async () => {
    const { steps } = await run(async (flow) => {
      await flow.step('Same', async () => 1)
      await flow.step('Same', async () => 2)
      await flow.sleep('Nap', '1 second')
      await flow.sleepUntil('Later', new Date())
      return flow.waitForEvent('Approve', { type: 'approve' })
    })
    expect(steps.map((s) => [s.kind, s.name, s.index, s.status])).toEqual([
      ['do', 'Same', 1, 'complete'],
      ['do', 'Same', 2, 'complete'],
      ['sleep', 'Nap', 1, 'complete'],
      ['sleep', 'Later', 1, 'complete'],
      ['waitForEvent', 'Approve', 1, 'complete'],
    ])
    expect(steps.map((s) => s.output)).toEqual([
      1,
      2,
      undefined,
      undefined,
      // What the wait took, without the secret; a short secret is left alone.
      { type: 'approve', payload: { by: 'ada', token: '[secret]' } },
    ])
  })

  it('lists the marks and runs of inline code as inline steps', async () => {
    const { steps } = await run(async (flow) => {
      flow.mark('Tidy', 'start')
      flow.mark('Tidy', 'end')
      await flow.inline('Calc', () => 7)
      await flow.step('Fetch', async () => 1)
    })
    expect(steps.map((s) => [s.kind, s.name, s.status, s.attempts])).toEqual([
      ['inline', 'Tidy', 'complete', undefined],
      ['inline', 'Calc', 'complete', undefined],
      ['do', 'Fetch', 'complete', expect.any(Array)],
    ])
  })

  it('cuts output past the limit and marks it cut', async () => {
    const { steps } = await run((flow) =>
      flow.step('Big', async () => 'é'.repeat(TEST_STEP_OUTPUT_LIMIT)),
    )
    const [big] = steps
    expect(big!.outputTruncated).toBe(true)
    const output = String(big!.output)
    expect(new TextEncoder().encode(output).length).toBeLessThanOrEqual(TEST_STEP_OUTPUT_LIMIT)
    expect(output).not.toContain('�')
  })

  // Escaping can double a cut output: a line past the reader's limit would hide the step for good.
  it('keeps every line readable, however its output escapes or its name runs', async () => {
    const { printed, steps } = await run(async (flow) => {
      await flow.step('Slashes', async () => '\\'.repeat(9000))
      await flow.step('n'.repeat(5000), async () => 1)
    })
    expect(printed.every((text) => text.length <= MAX_MARKER_LINE)).toBe(true)
    expect(steps.map((s) => [s.name.length, s.status])).toEqual([
      ['Slashes'.length, 'complete'],
      [MAX_NAME, 'complete'],
    ])
    expect(steps[0]!.outputTruncated).toBe(true)
  })

  it('never prints a test database’s address or password', async () => {
    const database = {
      connectionString: 'postgres://app:p%40ss-7731-x@127.0.0.1:5432/shop',
      password: 'p@ss-7731-x',
    }
    const { printed, steps } = await run(
      async (flow) => {
        await flow.step('Connect', async () => ({ at: database.connectionString }))
        await flow.step('Log in', async () => `as app with ${database.password}`)
        await flow.step('Parse', async () => new URL(database.connectionString).password)
        await flow.step('Fail', async () => 'getaddrinfo ENOTFOUND db.example.com')
      },
      { env: { HYPERDRIVE: database } },
    )
    expect(steps.map((s) => s.output)).toEqual([
      { at: '[secret]' },
      'as app with [secret]',
      '[secret]',
      'getaddrinfo ENOTFOUND [secret]',
    ])
    expect(printed.join()).not.toMatch(/ss-7731|example\.com/)
  })

  it('never prints a secret of the session, raw or escaped, but leaves a short one', async () => {
    for (const secret of [SECRET, QUOTED_SECRET]) {
      const { printed, steps } = await run(
        async (flow) => {
          await flow.step(`call ${secret}`, async () => ({ got: secret, list: [secret] }))
          await flow.step(
            'Fails',
            { retries: { limit: 0 } } as never,
            (async () => {
              throw new Error(`bad ${secret} and abc`)
            }) as never,
          )
        },
        { env: { API_TOKEN: secret, SHORT: 'abc' } },
      )
      expect(printed.length).toBeGreaterThan(0)
      for (const form of [
        secret,
        JSON.stringify(secret).slice(1, -1),
        JSON.stringify(JSON.stringify(secret)).slice(1, -1),
      ]) {
        // prettier-ignore
        expect(printed.some((text) => text.includes(form))).toBe(false)
      }
      expect(steps.map((s) => s.name)).toEqual(['call [secret]', 'Fails'])
      expect(steps[0]!.output).toEqual({ got: '[secret]', list: ['[secret]'] })
      // The short secret is below the floor for hiding: it stays.
      expect(steps[1]!.error!.message).toBe('bad [secret] and abc')
    }
  })

  it('prints no step keys of the run', async () => {
    const { printed } = await run((flow) => flow.step('Fetch', async () => 1))
    expect(printed.length).toBeGreaterThan(0)
    expect(printed.some((text) => text.includes('stepKeys'))).toBe(false)
  })

  it('prints every call of a run past the journal’s limit on them', async () => {
    const { steps } = await run(
      async (flow) => {
        for (let i = 0; i < 30; i++) await flow.step(`s${i}`, async () => i)
      },
      { journal: { maxCalls: 2 } },
    )
    expect(steps).toHaveLength(30)
    expect(steps.every((s) => s.status === 'complete')).toBe(true)
  })

  it('lists a run of 450 steps in full', async () => {
    const { steps } = await run(async (flow) => {
      for (let i = 0; i < 450; i++) await flow.step(`s${i}`, async () => i)
    })
    expect(steps).toHaveLength(450)
    expect(steps.at(-1)).toMatchObject({ name: 's449', status: 'complete', output: 449 })
  })

  it('lists nothing for a run with no instance id', async () => {
    const { steps, events } = await run((flow) => flow.step('Fetch', async () => 1), {
      instanceId: '',
    })
    expect(events).toEqual([])
    expect(steps).toEqual([])
  })

  describe('terminate', () => {
    const ask = (env: unknown, query = '?instanceId=i-1', given: string | null = token) =>
      mod.default.fetch(
        new Request(`http://x/${query}`, {
          method: 'POST',
          headers: {
            [TEST_ACTION_HEADER]: 'terminate',
            ...(given !== null && { [TEST_TOKEN_HEADER]: given }),
          },
        }),
        env,
        {},
      ) as Promise<Response>

    it('checks the token without the workflow’s code seeing it, whatever it patched', async () => {
      const seen: unknown[] = []
      // Built first: Node reads header values with charCodeAt as it builds a request.
      const request = new Request('http://x/?instanceId=i-1', {
        method: 'POST',
        headers: { [TEST_ACTION_HEADER]: 'terminate', [TEST_TOKEN_HEADER]: token },
      })
      const realGet = Headers.prototype.get
      const realCodeAt = String.prototype.charCodeAt
      Headers.prototype.get = function (this: Headers, name: string) {
        const value = realGet.call(this, name)
        seen.push(value)
        return value
      }
      String.prototype.charCodeAt = function (this: string, i: number) {
        seen.push(String(this))
        return realCodeAt.call(this, i)
      }
      try {
        const terminate = vi.fn(async () => {})
        const env = { WORKFLOW: { get: async () => ({ terminate }) } }
        const res = (await mod.default.fetch(request, env, {})) as Response
        expect(res.status).toBe(200)
      } finally {
        Headers.prototype.get = realGet
        String.prototype.charCodeAt = realCodeAt
      }
      expect(seen.some((value) => typeof value === 'string' && value.includes(token))).toBe(false)
    })

    it('ends the instance', async () => {
      const terminate = vi.fn(async () => {})
      const get = vi.fn(async () => ({ terminate }))
      const res = await ask({ WORKFLOW: { get } })
      expect(res.status).toBe(200)
      expect(await res.json()).toEqual({ status: 'terminated' })
      expect(get).toHaveBeenCalledWith('i-1')
      expect(terminate).toHaveBeenCalled()
    })

    it('answers 404 for an unknown instance, 409 when it cannot end, 400 with no id', async () => {
      const missing = { WORKFLOW: { get: async () => Promise.reject(new Error('not found')) } }
      expect((await ask(missing)).status).toBe(404)
      const ended = {
        WORKFLOW: {
          get: async () => ({ terminate: async () => Promise.reject(new Error('done')) }),
        },
      }
      const res = await ask(ended)
      expect(res.status).toBe(409)
      expect(await res.json()).toEqual({ error: 'This run has already ended.' })
      expect((await ask({}, '')).status).toBe(400)
    })

    // Anything that reaches the worker's port could send the header: only the runner has the token.
    it('ends nothing without the session’s token', async () => {
      const terminate = vi.fn(async () => {})
      const env = { WORKFLOW: { get: async () => ({ terminate }) } }
      expect((await ask(env, '?instanceId=i-1', null)).status).toBe(403)
      expect((await ask(env, '?instanceId=i-1', 'b'.repeat(32))).status).toBe(403)
      expect((await ask(env, '?instanceId=i-1', 'a')).status).toBe(403)
      expect(terminate).not.toHaveBeenCalled()
    })
  })

  it('refuses a class name that is not one, and a bad token', () => {
    expect(() =>
      testEntrySource({ entry: 'worker.js', className: 'X; evil()', token, secretNames: [] }),
    ).toThrow(/Not a class name/)
    expect(() =>
      testEntrySource({ entry: 'worker.js', className: 'Flow', token: '"; x', secretNames: [] }),
    ).toThrow(/Not a session token/)
  })
})

// The workflow's module runs before the entry's: if it replaces `console.log`, it must not see a step line.
describe('the test entry, with the held console.log', () => {
  let realDir: string
  beforeAll(async () => {
    realDir = await mkdtemp(join(tmpdir(), 'awaitstep-test-entry-log-'))
    await writeFile(
      join(realDir, 'worker.js'),
      `${flowSource(SDK_URL).replace('export class Flow', 'class Inner')}
const original = console.log;
globalThis.__seen = [];
console.log = (...args) => { globalThis.__seen.push(String(args[0])); };
export class Flow extends Inner {}
export const restore = () => { console.log = original; };
export default {};
`,
    )
    await writeFile(join(realDir, TEST_LOG_PATH), TEST_LOG_SOURCE)
    await writeFile(join(realDir, 'package.json'), '{"type":"module"}')
    await writeFile(
      join(realDir, 'entry.mjs'),
      testEntrySource({ entry: 'worker.js', className: 'Flow', token, secretNames: [] }),
    )
  })
  afterAll(async () => {
    await rm(realDir, { recursive: true, force: true })
  })

  it('prints through the console.log held before the workflow’s code ran', async () => {
    const printed = vi.spyOn(process.stdout, 'write').mockImplementation(() => true)
    // eslint-disable-next-line @typescript-eslint/no-explicit-any -- the generated module is untyped
    const entry: any = await import(pathToFileURL(join(realDir, 'entry.mjs')).href)
    g.__body = (flow: Wanted) => flow.step('Fetch', async () => 1)
    try {
      await new entry.Flow({ waitUntil() {} }, {}).run(
        { instanceId: 'i-1', payload: {}, timestamp: new Date() },
        fakeStep(),
      )
    } finally {
      entry.restore()
      printed.mockRestore()
    }
    const seen = g.__seen ?? []
    expect(seen.some((text) => text.includes('awaitstep-step'))).toBe(false)
  })
})
