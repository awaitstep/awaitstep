import { scheduleMarker } from '../../test-sessions/schedule-records.js'
import { afterEach, describe, it, expect, vi } from 'vitest'
import { TestSessionRefusal, toBundle, type TestSessionTarget } from '@awaitstep/codegen'
import { SandboxTestSessionRunner } from '../../test-sessions/sandbox-runner.js'
import { stepMarker } from '../../test-sessions/step-records.js'
import {
  SANDBOX_NOT_RUNNING,
  SANDBOX_NOT_STARTED,
  type SandboxFetchInit,
  type SandboxHandle,
  type SandboxProcess,
  type SandboxProcessOptions,
  type SandboxStartOptions,
} from '../../sandbox/handle.js'
import {
  TEST_ACTION_HEADER,
  TEST_ENTRY_PATH,
  TEST_TOKEN_HEADER,
} from '../../test-sessions/test-entry.js'

interface FetchCall {
  url: string
  init: SandboxFetchInit
  port?: number
}

/** A sandbox as the runner sees one: nothing runs in it until `start`. */
function makeFakeSandbox(
  options: {
    execSucceeds?: boolean
    portNeverOpens?: boolean
    logs?: { stdout?: string; stderr?: string; truncated?: boolean }
    /** A sandbox whose container is gone: every call but `start` and `destroy` fails as the real one's does. */
    notRunning?: boolean
  } = {},
) {
  const gone = () => {
    if (options.notRunning) throw new Error(SANDBOX_NOT_RUNNING)
  }
  const fake = {
    files: new Map<string, string>(),
    execs: [] as string[],
    started: [] as { command: string; options: SandboxProcessOptions }[],
    fetchCalls: [] as FetchCall[],
    waitedForPort: [] as { port: number; processId?: string }[],
    /** The time each wait was given: the install's, then the port's. */
    timeouts: [] as (number | undefined)[],
    /** Called as the install runs: a test moves the clock here. */
    onInstall: () => {},
    containerStarts: [] as SandboxStartOptions[],
    /** Every call in order, by name: what proves the container starts first. */
    calls: [] as string[],
    destroyed: 0,
    processes: [] as SandboxProcess[],
    killed: [] as string[],
    failWrites: false,
    async start(startOptions: SandboxStartOptions) {
      fake.calls.push('start')
      fake.containerStarts.push(startOptions)
    },
    async listProcesses() {
      gone()
      return fake.processes
    },
    async getProcess(id: string) {
      gone()
      return fake.processes.find((process) => process.id === id) ?? null
    },
    async killProcess(id: string) {
      gone()
      fake.killed.push(id)
      fake.processes = fake.processes.filter((process) => process.id !== id)
    },
    async writeFile(path: string, content: string) {
      gone()
      fake.calls.push('writeFile')
      if (fake.failWrites) throw new Error('internal: container /var/run/x refused')
      fake.files.set(path, content)
    },
    async readFile(): Promise<Uint8Array> {
      throw new Error('not used by the runner')
    },
    async exec(command: string, execOptions?: { timeout?: number }) {
      gone()
      fake.calls.push('exec')
      fake.execs.push(command)
      if (command.startsWith('npm install')) {
        fake.timeouts.push(execOptions?.timeout)
        fake.onInstall()
      }
      return {
        success: options.execSucceeds ?? true,
        stdout: '',
        stderr: 'npm ERR! boom',
        exitCode: 0,
      }
    },
    async startProcess(command: string, opts: SandboxProcessOptions) {
      gone()
      fake.started.push({ command, options: opts })
      fake.processes.push({ id: opts.processId, status: 'running' })
    },
    async waitForPort(port: number, waitOptions: { timeout: number; processId?: string }) {
      gone()
      fake.waitedForPort.push({ port, processId: waitOptions.processId })
      fake.timeouts.push(waitOptions.timeout)
      if (options.portNeverOpens) throw new Error('timed out waiting for port')
    },
    async getProcessLogs() {
      gone()
      return {
        stdout: options.logs?.stdout ?? '',
        stderr: options.logs?.stderr ?? '',
        truncated: options.logs?.truncated ?? false,
      }
    },
    async containerFetch(url: string, init: SandboxFetchInit, port: number) {
      gone()
      fake.fetchCalls.push({ url, init, port })
      return new Response(JSON.stringify({ instanceId: 'inst-1' }), { status: 200 })
    },
    async destroy() {
      fake.destroyed += 1
    },
  } satisfies SandboxHandle & Record<string, unknown>
  return fake
}

// The class a generated workflow bundle states it exports, as every one does.
const bundle = {
  ...toBundle({
    filename: 'worker.ts',
    source: 'export default {}',
    compiled: 'export default {}',
  }),
  entryClass: 'MyFlow',
}

function target(overrides: Partial<TestSessionTarget> = {}): TestSessionTarget {
  return {
    sessionId: 'S-Abc123',
    workflowId: 'wf-1',
    workflowName: 'My Flow',
    ...overrides,
  }
}

describe('SandboxTestSessionRunner', () => {
  it('hides a test database from what the container keeps of the worker’s output', async () => {
    const sandbox = makeFakeSandbox()
    const runner = new SandboxTestSessionRunner(() => sandbox)
    const testDatabases = { HYPERDRIVE: 'postgres://app:pw-7731@db.example.com/shop' }
    await runner.start(bundle, target({ testDatabases }))
    const { command, options } = sandbox.started[0]!
    expect(command).toMatch(/^node awaitstep-output\.mjs npx wrangler dev /)
    const filter = sandbox.files.get('/workspace/awaitstep-output.mjs')!
    expect(filter).toContain('db\\\\.example')
    expect(filter).toContain(
      JSON.stringify([stepMarker(options.processId!), scheduleMarker(options.processId!)]),
    )
  })

  it('derives a container id the API can record before the container exists', () => {
    const runner = new SandboxTestSessionRunner(() => makeFakeSandbox())
    // Lowercased, because the platform lowercases sandbox ids.
    expect(runner.containerId('S-Abc123')).toBe('test-s-abc123')
  })

  it('writes compiled code and starts wrangler as a named process', async () => {
    const sandbox = makeFakeSandbox()
    const runner = new SandboxTestSessionRunner(() => sandbox)

    const started = await runner.start(bundle, target())

    // `.js`, not `.ts`: uncompiled, `#app/worker` resolves to nothing and a
    // workflow with handler modules never starts.
    expect([...sandbox.files.keys()]).toEqual(
      expect.arrayContaining([
        '/workspace/worker.js',
        '/workspace/wrangler.json',
        '/workspace/package.json',
      ]),
    )
    expect(sandbox.files.has('/workspace/worker.ts')).toBe(false)
    expect(sandbox.started[0]!.command).toContain('wrangler dev')
    // A fixed process id is what lets a later request re-attach to the logs.
    const processId = sandbox.started[0]!.options?.processId
    expect(processId).toMatch(/^wrangler-dev-[0-9a-f]{32}$/)
    expect(started).toEqual({ processId, port: 8787 })
  })

  it('starts the container itself, first, with the time it may go unused', async () => {
    const sandbox = makeFakeSandbox()
    await new SandboxTestSessionRunner(() => sandbox, {
      inactivityTimeoutMs: 6 * 60_000,
      instance: 'standard-1',
    }).start(bundle, target())
    // Whatever stops a session, this is what stops its container when
    // nothing else does: a container without it runs, and bills, for hours.
    expect(sandbox.containerStarts).toEqual([
      { inactivityTimeoutMs: 6 * 60_000, instance: 'standard-1' },
    ])
    expect(sandbox.calls[0]).toBe('start')
  })

  it('gives a container five minutes unused when nothing says otherwise', async () => {
    const sandbox = makeFakeSandbox()
    await new SandboxTestSessionRunner(() => sandbox).start(bundle, target())
    expect(sandbox.containerStarts).toEqual([{ inactivityTimeoutMs: 5 * 60_000 }])
  })

  it('refuses every call on a session whose container is gone, and starts none', async () => {
    // A stream still open reads the logs after a stop. That read once
    // started a fresh, empty container that nothing stopped.
    const sandbox = makeFakeSandbox({ notRunning: true })
    const runner = new SandboxTestSessionRunner(() => sandbox)
    const handle = { sessionId: 's', containerId: 'test-s', processId: 'p', port: 8787 }
    const stopped = { status: 410, message: 'Test session has stopped' }

    await expect(runner.logs(handle)).rejects.toMatchObject(stopped)
    await expect(runner.instanceSteps(handle, 'i-1')).rejects.toMatchObject(stopped)
    await expect(runner.trigger(handle, {})).rejects.toMatchObject(stopped)
    await expect(runner.instanceStatus(handle, 'i-1')).rejects.toMatchObject(stopped)
    await expect(runner.terminate(handle, 'i-1')).rejects.toMatchObject(stopped)
    await expect(runner.startSchedules(handle, [])).rejects.toMatchObject(stopped)
    await expect(runner.stopSchedules(handle)).rejects.toMatchObject(stopped)
    expect(sandbox.containerStarts).toEqual([])
  })

  it('writes secrets as .dev.vars and leaves the file out when there are none', async () => {
    const withSecrets = makeFakeSandbox()
    await new SandboxTestSessionRunner(() => withSecrets).start(
      bundle,
      target({ secrets: { API_KEY: 'shh' } }),
    )
    // Quoted: unquoted, a `#` truncates the value and a newline declares a
    // whole new variable.
    expect(withSecrets.files.get('/workspace/.dev.vars')).toBe('API_KEY="shh"')

    const without = makeFakeSandbox()
    await new SandboxTestSessionRunner(() => without).start(bundle, target())
    expect(without.files.has('/workspace/.dev.vars')).toBe(false)
  })

  it('installs dependencies only when there are some', async () => {
    const none = makeFakeSandbox()
    await new SandboxTestSessionRunner(() => none).start(bundle, target())
    expect(none.execs.filter((cmd) => cmd.startsWith('npm install'))).toHaveLength(0)

    const some = makeFakeSandbox()
    await new SandboxTestSessionRunner(() => some).start(
      bundle,
      target({ dependencies: { nanoid: '5.0.0' } }),
    )
    expect(some.execs.some((cmd) => cmd.startsWith('npm install'))).toBe(true)
  })

  it('fails the start when dependencies cannot be installed', async () => {
    const sandbox = makeFakeSandbox({ execSucceeds: false })
    const runner = new SandboxTestSessionRunner(() => sandbox)
    await expect(
      runner.start(bundle, target({ dependencies: { nanoid: '5.0.0' } })),
    ).rejects.toThrow(/Dependency install failed/)
  })

  it('waits on the port itself, and stops waiting when the worker’s process has ended', async () => {
    const sandbox = makeFakeSandbox()
    const started = await new SandboxTestSessionRunner(() => sandbox).start(bundle, target())
    expect(sandbox.waitedForPort).toEqual([{ port: 8787, processId: started.processId }])
  })

  describe('a start with a time limit', () => {
    const slow = target({ dependencies: { 'left-pad': '1.3.0' } })

    afterEach(() => {
      vi.useRealTimers()
    })

    it('gives each wait what is left of it, never more than the wait’s own limit', async () => {
      vi.useFakeTimers({ toFake: ['Date'] })
      const sandbox = makeFakeSandbox()
      sandbox.onInstall = () => vi.advanceTimersByTime(50_000)
      await new SandboxTestSessionRunner(() => sandbox, { startTimeoutMs: 110_000 }).start(
        bundle,
        slow,
      )
      // 110s for the install (its own limit is 120s), then the 60s left for the worker.
      expect(sandbox.timeouts).toEqual([110_000, 60_000])
    })

    it('ends a start that has used its time, and disposes the container', async () => {
      // The caller has given up on it by then: a worker started after that
      // would run with no session to its name.
      vi.useFakeTimers({ toFake: ['Date'] })
      const sandbox = makeFakeSandbox()
      sandbox.onInstall = () => vi.advanceTimersByTime(120_000)
      const runner = new SandboxTestSessionRunner(() => sandbox, { startTimeoutMs: 120_000 })
      await expect(runner.start(bundle, slow)).rejects.toMatchObject({
        status: 504,
        message: 'Test session took too long to start',
      })
      expect(sandbox.started).toEqual([])
      expect(sandbox.destroyed).toBe(1)
    })
  })

  it('says a session is live only while its worker runs in its container', async () => {
    const handle = { sessionId: 's', containerId: 'test-s', processId: 'p', port: 8787 }
    const running = makeFakeSandbox()
    running.processes.push({ id: 'p', status: 'running' })
    expect(await new SandboxTestSessionRunner(() => running).isLive(handle)).toBe(true)

    const exited = makeFakeSandbox()
    exited.processes.push({ id: 'p', status: 'exited' })
    expect(await new SandboxTestSessionRunner(() => exited).isLive(handle)).toBe(false)

    const stopped = makeFakeSandbox({ notRunning: true })
    expect(await new SandboxTestSessionRunner(() => stopped).isLive(handle)).toBe(false)
    expect(stopped.containerStarts).toEqual([])
  })

  it('does not write a session off over a check it could not make', async () => {
    // A platform error for a moment is not a worker that has ended: the
    // session would be destroyed, with its runs, to be started again.
    const handle = { sessionId: 's', containerId: 'test-s', processId: 'p', port: 8787 }
    const flaky = makeFakeSandbox()
    flaky.getProcess = async () => {
      throw new Error('Durable Object is overloaded')
    }
    expect(await new SandboxTestSessionRunner(() => flaky).isLive(handle)).toBe(true)
  })

  it('fails the start when the port never opens, and reports the log tail', async () => {
    const sandbox = makeFakeSandbox({
      portNeverOpens: true,
      logs: { stderr: 'Error: no such binding\n' },
    })
    const runner = new SandboxTestSessionRunner(() => sandbox, { readyTimeoutMs: 2_000 })
    await expect(runner.start(bundle, target())).rejects.toThrow(/no such binding/)
  })

  it('asks to try again when no container comes up, and leaves none behind', async () => {
    // The platform refuses a start past the number of containers allowed at once.
    const sandbox = makeFakeSandbox()
    sandbox.start = async () => {
      throw new Error(`${SANDBOX_NOT_STARTED}: too many running`)
    }
    const runner = new SandboxTestSessionRunner(() => sandbox)
    const refusal = await runner.start(bundle, target()).catch((err: unknown) => err)
    expect(refusal).toBeInstanceOf(TestSessionRefusal)
    expect(refusal).toMatchObject({
      status: 429,
      retryAfterSeconds: 30,
      message:
        'No container could be started. The instance may be at its container limit: try again in a moment.',
    })
    expect(sandbox.destroyed).toBe(1)
  })

  it('disposes the container when the start fails', async () => {
    // Otherwise it runs and bills until the reaper notices, minutes later.
    const sandbox = makeFakeSandbox({ portNeverOpens: true })
    const runner = new SandboxTestSessionRunner(() => sandbox, { readyTimeoutMs: 1_000 })
    await expect(runner.start(bundle, target())).rejects.toThrow()
    expect(sandbox.destroyed).toBe(1)
  })

  it('proxies a trigger into the container instead of exposing a public URL', async () => {
    const sandbox = makeFakeSandbox()
    const runner = new SandboxTestSessionRunner(() => sandbox)
    const handle = { sessionId: 's', containerId: 'test-s', processId: 'p', port: 8787 }

    const result = await runner.trigger(handle, { email: 'a@b.c' })

    const call = sandbox.fetchCalls.at(-1)!
    expect(call.url).toBe('http://localhost:8787/')
    expect(call.init.method).toBe('POST')
    expect(call.init.body).toBe('{"email":"a@b.c"}')
    expect(call.port).toBe(8787)
    expect(result).toEqual({ status: 200, body: { instanceId: 'inst-1' } })
  })

  it('reads one instance by id', async () => {
    const sandbox = makeFakeSandbox()
    const runner = new SandboxTestSessionRunner(() => sandbox)
    await runner.instanceStatus(
      { sessionId: 's', containerId: 'test-s', processId: 'p', port: 8787 },
      'inst/1',
    )
    expect(sandbox.fetchCalls.at(-1)!.url).toBe('http://localhost:8787/?instanceId=inst%2F1')
  })

  it('sends an event as the worker’s own send-event request', async () => {
    const sandbox = makeFakeSandbox()
    const runner = new SandboxTestSessionRunner(() => sandbox)
    await runner.sendEvent(
      { sessionId: 's', containerId: 'test-s', processId: 'p', port: 8787 },
      'inst-1',
      'approval',
      { ok: true },
    )
    const call = sandbox.fetchCalls.at(-1)!
    expect(call.url).toBe('http://localhost:8787/')
    expect(call.init.method).toBe('POST')
    expect(JSON.parse(call.init.body as string)).toEqual({
      action: 'send-event',
      instanceId: 'inst-1',
      type: 'approval',
      payload: { ok: true },
    })
  })

  it('does not lose stdout or repeat stderr as the buffers grow', async () => {
    // wrangler writes warnings to stderr in almost every session, so a
    // single combined count resends them every time stdout advances.
    const logs = { stdout: 'one\n', stderr: 'warn\n' }
    const sandbox = makeFakeSandbox({ logs })
    const runner = new SandboxTestSessionRunner(() => sandbox)
    const handle = { sessionId: 's', containerId: 'test-s', processId: 'p', port: 8787 }

    const first = await runner.logs(handle)
    expect(first.entries.map((e) => e.text)).toEqual(['one', 'warn'])

    logs.stdout = 'one\ntwo\n'
    const second = await runner.logs(handle, first.cursor)
    expect(second.entries.map((e) => e.text)).toEqual(['two'])
  })

  it('says once, in Output, when a session has written more than is read', async () => {
    const logs = { stdout: 'one\n', stderr: '', truncated: true }
    const sandbox = makeFakeSandbox({ logs })
    const runner = new SandboxTestSessionRunner(() => sandbox)
    const handle = { sessionId: 's', containerId: 'test-s', processId: 'p', port: 8787 }

    const first = await runner.logs(handle)
    expect(first.entries.map((e) => e.text)).toEqual([
      'one',
      'Output is too long: the rest is not shown. Stop and start the session to see new output.',
    ])
    expect((await runner.logs(handle, first.cursor)).entries).toEqual([])
  })

  it('disposes the container, including one that never started', async () => {
    const sandbox = makeFakeSandbox()
    const runner = new SandboxTestSessionRunner(() => sandbox)
    // No process or port: what the reaper has for a reservation that never
    // reported back.
    await runner.stop({ sessionId: 's', containerId: 'test-s' })
    expect(sandbox.destroyed).toBe(1)
  })

  it('never lets a failed disposal escape', async () => {
    const sandbox = makeFakeSandbox()
    sandbox.destroy = async () => {
      throw new Error('already gone')
    }
    const runner = new SandboxTestSessionRunner(() => sandbox)
    await expect(runner.stop({ sessionId: 's', containerId: 'test-s' })).resolves.toBeUndefined()
  })

  describe('steps and terminate', () => {
    const handle = { sessionId: 's', containerId: 'test-s', processId: 'p', port: 8787 }
    const line = (event: Record<string, unknown>, runId = 'i-1', mark = 'p') =>
      `${stepMarker(mark)}${JSON.stringify({ runId, createdAt: 1, codeAt: 1, cut: false, event: { expectBy: 99, ...event } })}`
    const fetchRef = { name: 'Fetch', kind: 'do', index: 0 }

    it('runs a session through its test entry, a workflow and a script alike', async () => {
      const sandbox = makeFakeSandbox()
      const runner = new SandboxTestSessionRunner(() => sandbox)
      await runner.start(bundle, target({ secrets: { API_TOKEN: 'hunter2-secret' } }))
      const config = JSON.parse(sandbox.files.get('/workspace/wrangler.json')!) as { main: string }
      expect(config.main).toBe(`./${TEST_ENTRY_PATH}`)
      const entry = sandbox.files.get(`/workspace/${TEST_ENTRY_PATH}`)!
      // A random marker, carried in the process id: never one the session id gives.
      const processId = sandbox.started.at(-1)!.options!.processId!
      expect(processId).toMatch(/^wrangler-dev-[0-9a-f]{32}$/)
      expect(entry).toContain(JSON.stringify(stepMarker(processId)))
      expect(entry).not.toContain(stepMarker('S-Abc123'))
      const again = makeFakeSandbox()
      await new SandboxTestSessionRunner(() => again).start(bundle, target())
      expect(again.started.at(-1)!.options!.processId).not.toBe(processId)
      // Its secrets by name, read from the env at run time: never their values.
      expect(entry).toContain('"API_TOKEN"')
      expect(entry).not.toContain('hunter2-secret')

      // A function runs through its own entry too, which only reports its schedules' runs.
      const script = makeFakeSandbox()
      await new SandboxTestSessionRunner(() => script).start(bundle, target({ kind: 'script' }))
      const scriptEntry = script.files.get(`/workspace/${TEST_ENTRY_PATH}`)!
      expect(scriptEntry).toContain('export * from "./worker.js"')
      expect(scriptEntry).not.toContain('terminate')
      expect(JSON.parse(script.files.get('/workspace/wrangler.json')!).main).toBe(
        `./${TEST_ENTRY_PATH}`,
      )
    })

    it('shows a schedule’s report in Output as its block', async () => {
      const report = `${scheduleMarker('p')}${JSON.stringify({ schedule: 'UTC 0 9 * * *', ok: true, output: '{}' })}`
      const sandbox = makeFakeSandbox({ logs: { stdout: `before\n${report}\n` } })
      const runner = new SandboxTestSessionRunner(() => sandbox)
      const page = await runner.logs(handle)
      expect(page.entries.map(({ stream, text }) => ({ stream, text }))).toEqual([
        { stream: 'stdout', text: 'before' },
        { stream: 'stdout', text: 'Schedule UTC 0 9 * * *\n{}' },
      ])
    })

    it('reads one instance’s steps from the step lines, and leaves them out of Output', async () => {
      const logs = {
        stdout: [
          'hello',
          line({ t: 'step-start', ...fetchRef, attempt: 1, at: 1 }),
          line({ t: 'step-end', ...fetchRef, attempt: 1, status: 'complete', output: '{"ok":true}', at: 2 }), // prettier-ignore
          line({ t: 'step-start', name: 'Other', kind: 'do', index: 0, attempt: 1, at: 1 }, 'i-2'),
          // A line the code printed with a marker it guessed: not a step here.
          line({ t: 'step-end', name: 'Forged', kind: 'do', index: 0, attempt: 1, status: 'complete', at: 2 }, 'i-1', 's'), // prettier-ignore
          'bye',
          '',
        ].join('\n'),
      }
      const runner = new SandboxTestSessionRunner(() => makeFakeSandbox({ logs }))

      const steps = await runner.instanceSteps(handle, 'i-1')
      expect(steps!.steps.map((step) => [step.name, step.status, step.output])).toEqual([
        ['Fetch', 'complete', { ok: true }],
      ])

      const page = await runner.logs(handle)
      expect(page.entries.map((entry) => entry.text)).toEqual([
        'hello',
        expect.stringContaining('Forged'),
        'bye',
      ])
      // The cursor counts what was shown: a new line after the step lines still comes through.
      logs.stdout += 'later\n'
      expect((await runner.logs(handle, page.cursor)).entries.map((e) => e.text)).toEqual(['later'])
    })

    it('ends one instance through the session’s own entry', async () => {
      const sandbox = makeFakeSandbox()
      const runner = new SandboxTestSessionRunner(() => sandbox)
      await runner.terminate(handle, 'inst/1')
      const call = sandbox.fetchCalls.at(-1)!
      expect(call.url).toBe('http://localhost:8787/?instanceId=inst%2F1')
      expect(call.init.method).toBe('POST')
      const headers = call.init.headers as Record<string, string>
      expect(headers[TEST_ACTION_HEADER]).toBe('terminate')
      // The session's token, from its process id: what the entry checks.
      expect(headers[TEST_TOKEN_HEADER]).toBe('p')
    })
  })

  describe('schedules', () => {
    const handle = {
      sessionId: 'S-Abc123',
      containerId: 'test-s-abc123',
      processId: 'wrangler-dev-token',
      port: 8787,
    }

    it('writes the fires and its Start’s id, and runs the loop beside the worker', async () => {
      const sandbox = makeFakeSandbox()
      sandbox.processes.push({ id: 'wrangler-dev-token', status: 'running' })
      const runner = new SandboxTestSessionRunner(() => sandbox)
      await runner.startSchedules(handle, [
        { at: 60_000, cron: '0 9 * * *', timezone: 'Europe/Berlin' },
      ])
      expect(JSON.parse(sandbox.files.get('/workspace/.awaitstep-schedules/fires.json')!)).toEqual([
        { at: 60_000, name: 'Europe/Berlin 0 9 * * *' },
      ])
      expect(sandbox.files.get('/workspace/.awaitstep-schedules/loop.mjs')).toContain(
        '/cdn-cgi/local/scheduled',
      )
      const generation = sandbox.files.get('/workspace/.awaitstep-schedules/current')!
      const started = sandbox.started.at(-1)!
      expect(started.options?.processId).toBe(`schedules-${generation}`)
      expect(started.command).toBe(
        `node .awaitstep-schedules/loop.mjs '.awaitstep-schedules/fires.json' '.awaitstep-schedules/current' '${generation}' 'http://127.0.0.1:8787'`,
      )
    })

    it('sets nothing up in a container whose worker is gone', async () => {
      const sandbox = makeFakeSandbox()
      const runner = new SandboxTestSessionRunner(() => sandbox)
      await expect(runner.startSchedules(handle, [])).rejects.toMatchObject({ status: 410 })
      await expect(runner.stopSchedules(handle)).rejects.toMatchObject({ status: 410 })
      expect(sandbox.files.size).toBe(0)
      expect(sandbox.started).toEqual([])
    })

    it('keeps the platform’s own error out of what the client is told', async () => {
      const sandbox = makeFakeSandbox()
      sandbox.processes.push({ id: 'wrangler-dev-token', status: 'running' })
      sandbox.failWrites = true
      const runner = new SandboxTestSessionRunner(() => sandbox)
      await expect(runner.startSchedules(handle, [])).rejects.toThrow(
        /^Could not start the schedules$/,
      )
    })

    it('ends the running loop on stop and before a new start, never the worker', async () => {
      const sandbox = makeFakeSandbox()
      sandbox.processes.push({ id: 'wrangler-dev-token', status: 'running' })
      const runner = new SandboxTestSessionRunner(() => sandbox)
      await runner.startSchedules(handle, [])
      const first = sandbox.started.at(-1)!.options!.processId!
      await runner.startSchedules(handle, [])
      expect(sandbox.killed).toEqual([first])
      await runner.stopSchedules(handle)
      expect(sandbox.killed).toHaveLength(2)
      expect(sandbox.processes).toEqual([{ id: 'wrangler-dev-token', status: 'running' }])
      // A loop the kill missed finds no Start of its own and fires nothing.
      expect(sandbox.files.get('/workspace/.awaitstep-schedules/current')).toBe('')
    })
  })
})
