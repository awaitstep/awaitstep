import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { pathToFileURL } from 'node:url'
import { TEST_STEP_OUTPUT_LIMIT } from '@awaitstep/codegen'
import { SCHEDULE_ANSWER_MS } from '../../test-sessions/test-entry.js'
import { scheduleMarker, scheduleReportEntry } from '../../test-sessions/schedule-records.js'
import {
  TEST_LOG_PATH,
  TEST_LOG_SOURCE,
  testEntrySource,
  testScriptEntrySource,
} from '../../test-sessions/test-entry.js'

/**
 * Both test entries run in Node against a stand-in entry whose `scheduled`
 * does what the env tells it: returns the runs a generated one returns, or
 * throws. What the entry prints is read back as Output shows it.
 */

const SECRET = 'hunter2-very-secret'
const token = 'b'.repeat(32)
const marker = scheduleMarker(token)

const WORKER = `
export class Flow {}
export class Counter {}
export default {
  async fetch(request, env) { return new Response("ok " + env.API_TOKEN.length); },
  async scheduled(controller, env) {
    if (env.mode === "throw") throw new TypeError("no email for " + env.API_TOKEN);
    if (env.mode === "none") return undefined;
    return env.runs;
  },
};
`

type Global = { __printed?: string[] }
const g = globalThis as Global

let dir: string
// eslint-disable-next-line @typescript-eslint/no-explicit-any -- the generated modules are untyped
let entries: Record<'workflow' | 'script', any>

beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), 'awaitstep-schedule-entry-'))
  await writeFile(join(dir, 'worker.js'), WORKER)
  await writeFile(
    join(dir, TEST_LOG_PATH),
    // The session's own helpers, with `log` read back by the test.
    TEST_LOG_SOURCE.replace(
      'export const log = console.log.bind(console);',
      'export const log = (text) => globalThis.__printed?.push(text);',
    ),
  )
  await writeFile(join(dir, 'package.json'), '{"type":"module"}')
  const options = { entry: 'worker.js', token, secretNames: ['API_TOKEN'] }
  await writeFile(join(dir, 'workflow.mjs'), testEntrySource({ ...options, className: 'Flow' }))
  await writeFile(join(dir, 'script.mjs'), testScriptEntrySource(options))
  entries = {
    workflow: await import(pathToFileURL(join(dir, 'workflow.mjs')).href),
    script: await import(pathToFileURL(join(dir, 'script.mjs')).href),
  }
  // Entries whose default is not a plain object of handlers.
  await writeFile(join(dir, 'class.js'), 'export default class Handler {}\n')
  await writeFile(
    join(dir, 'fetch-only.js'),
    'export default { fetch() { return new Response("f") } };\n',
  )
  await writeFile(join(dir, 'class.mjs'), testScriptEntrySource({ ...options, entry: 'class.js' }))
  await writeFile(
    join(dir, 'fetch-only.mjs'),
    testScriptEntrySource({ ...options, entry: 'fetch-only.js' }),
  )
})

afterAll(async () => {
  await rm(dir, { recursive: true, force: true })
})

/** Fires the entry's `scheduled` and returns what Output would show of it. */
async function fire(kind: 'workflow' | 'script', env: Record<string, unknown>) {
  const printed: string[] = []
  g.__printed = printed
  let thrown: unknown
  let returned: unknown
  try {
    returned = await entries[kind].default.scheduled(
      { cron: 'UTC */1 * * * *', scheduledTime: 0 },
      { API_TOKEN: SECRET, ...env },
      { waitUntil() {} },
    )
  } catch (error) {
    thrown = error
  } finally {
    delete g.__printed
  }
  return { returned, thrown, shown: printed.map((line) => scheduleReportEntry(line, marker)) }
}

describe.each(['workflow', 'script'] as const)('a %s session’s scheduled run', (kind) => {
  it('is shown as its schedule’s block over what it returned, secrets out', async () => {
    const runs = [
      { schedule: 'UTC */1 * * * *', result: { user: { name: 'Ada' }, key: SECRET } },
      { schedule: 'Europe/Berlin 0 9 * * *', result: 'plain text' },
    ]
    const { returned, shown } = await fire(kind, { runs })
    expect(returned).toBe(runs)
    expect(shown).toEqual([
      {
        stream: 'stdout',
        text: `Schedule UTC */1 * * * *\n${JSON.stringify(
          { user: { name: 'Ada' }, key: '[secret]' },
          null,
          2,
        )}`,
      },
      { stream: 'stdout', text: 'Schedule Europe/Berlin 0 9 * * *\nplain text' },
    ])
  })

  it('says it ran when it returned nothing to show', async () => {
    const { shown } = await fire(kind, { mode: 'none' })
    expect(shown).toEqual([{ stream: 'stdout', text: 'Schedule UTC */1 * * * *' }])
  })

  it('says nothing ran when no schedule by that name did', async () => {
    const { shown } = await fire(kind, { runs: [] })
    expect(shown).toEqual([])
  })

  it('shows the error it ended with, secrets out, and still throws it', async () => {
    const { thrown, shown } = await fire(kind, { mode: 'throw' })
    expect(thrown).toBeInstanceOf(TypeError)
    expect(shown).toEqual([
      {
        stream: 'stderr',
        text: 'Schedule UTC */1 * * * * failed\nTypeError: no email for [secret]',
      },
    ])
  })

  it('prints a result JSON can’t, and never turns a run that worked into a failure', async () => {
    const cyclic = Object.create(null) as Record<string, unknown>
    cyclic['self'] = cyclic
    const { thrown, shown } = await fire(kind, {
      runs: [
        { schedule: 'UTC 1 * * * *', result: cyclic },
        { schedule: 'UTC 2 * * * *', result: 10n },
      ],
    })
    expect(thrown).toBeUndefined()
    expect(shown).toEqual([
      { stream: 'stdout', text: 'Schedule UTC 1 * * * *\n[unprintable]' },
      { stream: 'stdout', text: 'Schedule UTC 2 * * * *\n10' },
    ])
  })

  it.each([
    ['JSON', () => Response.json({ user: 'ada' }), `{\n  "user": "ada"\n}`],
    [
      'plain text',
      () => new Response('done', { headers: { 'content-type': 'text/plain' } }),
      'done',
    ],
    [
      'a file, unread',
      () => new Response('PK', { headers: { 'content-type': 'application/zip' } }),
      null,
    ],
    [
      'a JSON stream, unread',
      () => new Response('{}', { headers: { 'content-type': 'application/json-seq' } }),
      null,
    ],
  ])('shows a function’s %s answer', async (_name, answer, body) => {
    const { shown } = await fire(kind, {
      runs: [{ schedule: 'UTC */1 * * * *', result: answer() }],
    })
    expect(shown).toEqual([
      {
        stream: 'stdout',
        text: body === null ? 'Schedule UTC */1 * * * *' : `Schedule UTC */1 * * * *\n${body}`,
      },
    ])
  })

  it('reads an endless answer only so far, and a silent one only so long', async () => {
    const endless = new Response(
      new ReadableStream({ pull: (c) => c.enqueue(new TextEncoder().encode('x'.repeat(1024))) }),
      { headers: { 'content-type': 'text/plain' } },
    )
    const { shown } = await fire(kind, { runs: [{ schedule: 'UTC */1 * * * *', result: endless }] })
    expect(shown[0]!.text.endsWith('…')).toBe(true)
    expect(shown[0]!.text.length).toBeLessThan(TEST_STEP_OUTPUT_LIMIT + 64)

    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] })
    try {
      const silent = new Response(new ReadableStream({ start() {} }), {
        headers: { 'content-type': 'text/plain' },
      })
      const fired = fire(kind, { runs: [{ schedule: 'UTC */1 * * * *', result: silent }] })
      await vi.advanceTimersByTimeAsync(SCHEDULE_ANSWER_MS + 10)
      const { shown: after } = await fired
      expect(after).toEqual([{ stream: 'stdout', text: 'Schedule UTC */1 * * * *' }])
    } finally {
      vi.useRealTimers()
    }
  })

  it('cuts a long result to the limit a step’s output keeps', async () => {
    const long = 'x'.repeat(TEST_STEP_OUTPUT_LIMIT + 100)
    const { shown } = await fire(kind, { runs: [{ schedule: 'UTC */1 * * * *', result: long }] })
    const text = shown[0]!.text
    expect(text.endsWith('…')).toBe(true)
    expect(text.length).toBeLessThan(long.length)
  })
})

describe('a function session’s entry', () => {
  it('answers fetch as the function does, with the env it was given, and keeps its exports', async () => {
    const response = (await entries.script.default.fetch(new Request('https://x/'), {
      API_TOKEN: 'abc',
    })) as Response
    expect(await response.text()).toBe('ok 3')
    expect(entries.script.Counter).toBeTypeOf('function')
  })

  it('leaves a default that is not an object of handlers as it is, and adds no scheduled', async () => {
    const asClass = await import(pathToFileURL(join(dir, 'class.mjs')).href)
    expect(asClass.default.name).toBe('Handler')
    const fetchOnly = await import(pathToFileURL(join(dir, 'fetch-only.mjs')).href)
    expect(fetchOnly.default.scheduled).toBeUndefined()
    expect(await (fetchOnly.default.fetch() as Response).text()).toBe('f')
  })
})
