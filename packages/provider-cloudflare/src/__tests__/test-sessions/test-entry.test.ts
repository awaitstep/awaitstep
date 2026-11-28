import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { pathToFileURL } from 'node:url'
import { TEST_STEP_OUTPUT_LIMIT } from '@awaitstep/codegen'
import {
  MAX_MARKER_LINE,
  MAX_NAME,
  parseStepMarker,
  stepMarker,
  type StepEvent,
} from '../../test-sessions/step-records.js'
import {
  TEST_ACTION_HEADER,
  TEST_LOG_PATH,
  TEST_LOG_SOURCE,
  TEST_TOKEN_HEADER,
  testEntrySource,
} from '../../test-sessions/test-entry.js'

/**
 * The generated entry, run in Node against a stand-in for the compiled
 * workflow: what it prints for each step, and how it ends an instance.
 */

const SECRET = 'hunter2-very-secret'
const token = 'a'.repeat(32)
const marker = stepMarker(token)

// The workflow the entry wraps: its `run` does whatever the test hands it.
const WORKER = `
export class Flow {
  constructor(env) { this.env = env; }
  async run(event, step) { return globalThis.__body(event, step); }
}
export const other = 42;
export default {
  async fetch() { return new Response("from the workflow"); },
  async scheduled() { return "scheduled"; },
};
`

let dir: string
// eslint-disable-next-line @typescript-eslint/no-explicit-any
let mod: any

beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), 'awaitstep-test-entry-'))
  await writeFile(join(dir, 'worker.js'), WORKER)
  // Stands in for the held `console.log`, so a test reads what the entry prints.
  await writeFile(
    join(dir, TEST_LOG_PATH),
    'export const log = (text) => globalThis.__printed?.push(text);\n',
  )
  const source = testEntrySource({
    entry: 'worker.js',
    className: 'Flow',
    token,
    secretNames: ['API_TOKEN', 'SHORT'],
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
    extra() {
      return 'kept'
    },
  }
}

async function run(
  body: (step: ReturnType<typeof fakeStep>) => Promise<unknown>,
  options: { instanceId?: string; env?: Record<string, unknown> } = {},
) {
  const printed: string[] = []
  ;(globalThis as { __printed?: string[] }).__printed = printed
  ;(globalThis as { __body?: unknown }).__body = (_event: unknown, step: never) => body(step)
  const flow = new mod.Flow(options.env ?? { API_TOKEN: SECRET, SHORT: 'abc' })
  let thrown: unknown
  try {
    await flow.run({ instanceId: options.instanceId ?? 'i-1', payload: {} }, fakeStep())
  } catch (error) {
    thrown = error
  } finally {
    delete (globalThis as { __printed?: string[] }).__printed
  }
  const events = printed
    .map((text) => parseStepMarker(text, marker))
    .filter((e): e is StepEvent => e !== null)
  return { printed, events, thrown }
}

describe('the test entry', () => {
  it('re-exports the workflow’s module, its own default handlers kept', async () => {
    expect(mod.other).toBe(42)
    expect(await mod.default.scheduled()).toBe('scheduled')
    const res = await mod.default.fetch(new Request('http://x/'), {}, {})
    expect(await res.text()).toBe('from the workflow')
  })

  it('reports a step’s retries with their errors, then its output', async () => {
    let tries = 0
    const { events } = await run((step) =>
      step.do('Flaky', async () => {
        tries += 1
        if (tries < 3) throw new Error(`try ${tries} with ${SECRET}`)
        return { ok: true }
      }),
    )
    expect(events.map((e) => [e.event, e.attempt])).toEqual([
      ['attempt', 1],
      ['attemptFailed', 1],
      ['attempt', 2],
      ['attemptFailed', 2],
      ['attempt', 3],
      ['done', undefined],
    ])
    expect(events[1]!.error).toEqual({ name: 'Error', message: 'try 1 with [secret]' })
    expect(events.at(-1)!.output).toEqual({ ok: true })
  })

  it('reports a step that gives up as failed, and rethrows', async () => {
    const { events, thrown } = await run((step) =>
      step.do('Broken', async () => {
        throw new TypeError('nope')
      }),
    )
    expect(events.at(-1)).toMatchObject({ event: 'failed', error: { name: 'TypeError' } })
    expect((thrown as Error).message).toBe('nope')
  })

  it('names each occurrence of a step, and reports sleeps and waits', async () => {
    const { events } = await run(async (step) => {
      await step.do('Same', async () => 1)
      await step.do('Same', async () => 2)
      await step.sleep('Nap', '1 second')
      await step.sleepUntil('Later', new Date())
      return step.waitForEvent('Approve', { type: 'approve' })
    })
    const done = events.filter((e) => e.event === 'done').map((e) => [e.kind, e.name, e.index])
    expect(done).toEqual([
      ['do', 'Same', 1],
      ['do', 'Same', 2],
      ['sleep', 'Nap', 1],
      ['sleep', 'Later', 1],
      ['waitForEvent', 'Approve', 1],
    ])
    expect(events.filter((e) => e.event === 'waiting').map((e) => e.name)).toEqual([
      'Nap',
      'Later',
      'Approve',
    ])
    // What the wait took, without the secret; a short secret is left alone.
    expect(events.at(-1)!.output).toEqual({
      type: 'approve',
      payload: { by: 'ada', token: '[secret]' },
    })
  })

  it('cuts output past the limit and marks it cut', async () => {
    const { events } = await run((step) =>
      step.do('Big', async () => 'é'.repeat(TEST_STEP_OUTPUT_LIMIT)),
    )
    const done = events.at(-1)!
    expect(done.outputTruncated).toBe(true)
    expect(new TextEncoder().encode(done.output as string).length).toBeLessThanOrEqual(
      TEST_STEP_OUTPUT_LIMIT,
    )
    expect(done.output as string).not.toContain('�')
  })

  // Escaping can double a cut output: a line past the reader's limit would hide the step for good.
  it('keeps every line readable, however its output escapes or its name runs', async () => {
    const { printed, events } = await run(async (step) => {
      await step.do('Slashes', async () => '\\'.repeat(9000))
      await step.do('n'.repeat(5000), async () => 1)
    })
    expect(printed.every((text) => text.length <= MAX_MARKER_LINE)).toBe(true)
    const slashes = events.filter((e) => e.name === 'Slashes').at(-1)!
    expect(slashes).toMatchObject({ event: 'done', outputTruncated: true })
    const named = events.filter((e) => e.kind === 'do' && e.name.startsWith('n'))
    expect(named.map((e) => e.name.length)).toEqual([MAX_NAME, MAX_NAME])
  })

  it('leaves the rest of step as it was', async () => {
    const { events } = await run(async (step) => {
      expect(step.extra()).toBe('kept')
    })
    expect(events).toEqual([])
  })

  it('reports nothing for a run with no instance id', async () => {
    const { printed } = await run((step) => step.do('Fetch', async () => 1), { instanceId: '' })
    expect(printed).toEqual([])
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

  it('refuses a class name that is not one', () => {
    expect(() =>
      testEntrySource({ entry: 'worker.js', className: 'X; evil()', token, secretNames: [] }),
    ).toThrow(/Not a class name/)
    expect(() =>
      testEntrySource({ entry: 'worker.js', className: 'Flow', token: '"; x', secretNames: [] }),
    ).toThrow(/Not a session token/)
  })

  it('keeps a secret out of a step’s name', async () => {
    const { events } = await run((step) => step.do(`call ${SECRET}`, async () => 1))
    expect(events.every((e) => e.name === 'call [secret]')).toBe(true)
  })
})

// The workflow's module runs before the entry's: if it replaces `console.log`, it must not see a step line.
describe('the test entry, with the held console.log', () => {
  let realDir: string
  beforeAll(async () => {
    realDir = await mkdtemp(join(tmpdir(), 'awaitstep-test-entry-log-'))
    await writeFile(
      join(realDir, 'worker.js'),
      `const original = console.log;
globalThis.__seen = [];
console.log = (...args) => { globalThis.__seen.push(String(args[0])); };
export class Flow {
  constructor(env) { this.env = env; }
  async run(event, step) { return step.do("Fetch", async () => 1); }
}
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
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const entry: any = await import(pathToFileURL(join(realDir, 'entry.mjs')).href)
    try {
      await new entry.Flow({}).run(
        { instanceId: 'i-1' },
        {
          do: async (_name: string, callback: (c: unknown) => unknown) => callback({ attempt: 1 }),
        },
      )
    } finally {
      entry.restore()
      printed.mockRestore()
    }
    const seen = (globalThis as { __seen?: string[] }).__seen ?? []
    expect(seen.some((text) => text.includes('awaitstep-step'))).toBe(false)
  })
})
