import { afterEach, describe, it, expect, vi } from 'vitest'
import {
  ContainerSandbox,
  type SandboxContainer,
  type SandboxContainerExecOptions,
} from '../../sandbox/container-sandbox.js'
import {
  SANDBOX_NOT_RUNNING,
  durationMs,
  isSandboxNotRunning,
  isSandboxNotStarted,
} from '../../sandbox/handle.js'

const bytes = (text: string) => new TextEncoder().encode(text).buffer as ArrayBuffer

function streamOf(text: string): ReadableStream<Uint8Array> {
  return new ReadableStream({
    start(controller) {
      if (text) controller.enqueue(new TextEncoder().encode(text))
      controller.close()
    },
  })
}

type Reply = { exitCode?: number; stdout?: string; stderr?: string }

/** The platform's container, as far as a sandbox uses it. */
function makeContainer(reply: (argv: string[]) => Reply = () => ({})) {
  const fake = {
    running: false,
    /** Unset, as with a configuration that holds the one image and size itself. */
    images: undefined as Record<string, string> | undefined,
    starts: [] as unknown[],
    timeouts: [] as number[],
    execs: [] as { argv: string[]; options?: SandboxContainerExecOptions }[],
    destroyed: 0,
    failTimeout: false,
    /** Why the platform brings no container up, when it does not. */
    refused: '',
    failStart: '',
    failDestroy: false,
    start(options: unknown) {
      if (fake.failStart) throw new Error(fake.failStart)
      if (fake.running) throw new Error('already running')
      fake.starts.push(options)
      fake.running = true
    },
    async setInactivityTimeout(ms: number) {
      if (fake.failTimeout) throw new Error('timeout refused')
      fake.timeouts.push(ms)
    },
    async exec(argv: string[], options?: SandboxContainerExecOptions) {
      // The first command of a start, which only waits for the container.
      const probe = argv.join(' ') === 'true'
      if (probe && fake.refused) {
        fake.running = false
        throw new Error(fake.refused)
      }
      if (!probe) fake.execs.push({ argv, options })
      const { exitCode = 0, stdout = '', stderr = '' } = probe ? {} : reply(argv)
      return {
        stdout: streamOf(stdout),
        stderr: streamOf(stderr),
        exitCode: Promise.resolve(exitCode),
        output: async () => ({ stdout: bytes(stdout), stderr: bytes(stderr), exitCode }),
      }
    },
    async destroy() {
      fake.destroyed += 1
      if (fake.failDestroy) throw new Error('destroy refused')
      fake.running = false
    },
    getTcpPort(port: number) {
      return {
        fetch: async (url: string) => new Response(`${port} ${url}`, { status: 200 }),
      }
    },
  } satisfies SandboxContainer & Record<string, unknown>
  return fake
}

function makeStorage() {
  const values = new Map<string, unknown>()
  return {
    values,
    async get<T>(key: string) {
      return values.get(key) as T | undefined
    },
    async put(key: string, value: unknown) {
      values.set(key, value)
    },
    async deleteAll() {
      values.clear()
    },
  }
}

const files = {
  written: [] as string[],
  async writeFile(path: string) {
    files.written.push(path)
  },
  async readFile() {
    return new Response('content')
  },
}

function sandboxOn(container: ReturnType<typeof makeContainer>, storage = makeStorage()) {
  return new ContainerSandbox(container, files, storage, async () => {})
}

describe('ContainerSandbox', () => {
  it('never asks the platform for more unused time than it allows', async () => {
    // It refuses more than six hours, and a refused timeout fails every start.
    const container = makeContainer()
    await sandboxOn(container).start({ inactivityTimeoutMs: 24 * 3_600_000 })
    expect(container.timeouts).toEqual([6 * 3_600_000])
    expect(container.running).toBe(true)
  })

  it('starts the container once, with Internet access, then sets the time it may go unused', async () => {
    const container = makeContainer()
    const sandbox = sandboxOn(container)
    await sandbox.start({ inactivityTimeoutMs: 300_000 })
    await sandbox.start({ inactivityTimeoutMs: 300_000 })
    expect(container.starts).toEqual([{ enableInternet: true }])
    expect(container.timeouts).toEqual([300_000, 300_000])
  })

  describe('where the configuration names images for each start to pick from', () => {
    it('starts the image and the size it is asked for', async () => {
      const container = makeContainer()
      container.images = { sandbox: 'registry/sandbox@sha256:abc' }
      await sandboxOn(container).start({ inactivityTimeoutMs: 1000, instance: 'standard-1' })
      expect(container.starts).toEqual([
        { image: 'registry/sandbox@sha256:abc', instance: 'standard-1', enableInternet: true },
      ])
    })

    it('starts a basic container when no size is asked for', async () => {
      const container = makeContainer()
      container.images = { sandbox: 'registry/sandbox@sha256:abc' }
      await sandboxOn(container).start({ inactivityTimeoutMs: 1000 })
      expect(container.starts).toMatchObject([{ instance: 'basic' }])
    })
  })

  it('starts nothing when the image it is asked for is not among the configured ones', async () => {
    const container = makeContainer()
    container.images = { sandbox: 'registry/sandbox@sha256:abc' }
    await expect(
      sandboxOn(container).start({ inactivityTimeoutMs: 1000, image: 'other' }),
    ).rejects.toThrow('No "other" image is configured')
    expect(container.starts).toEqual([])
  })

  it.each([[undefined], [{}]])(
    'leaves the image and the size to a configuration that holds them (images: %j)',
    async (images) => {
      // Such a configuration also holds how many containers may run at once.
      const container = makeContainer()
      container.images = images
      await sandboxOn(container).start({ inactivityTimeoutMs: 1000, instance: 'standard-1' })
      expect(container.starts).toEqual([{ enableInternet: true }])
      expect(container.timeouts).toEqual([1000])
    },
  )

  it('reads a start the platform refuses outright the same way', async () => {
    // Which of a start's steps the platform refuses at is its own business.
    const container = makeContainer()
    container.failStart = 'no capacity'
    const storage = makeStorage()
    const failure = await sandboxOn(container, storage)
      .start({ inactivityTimeoutMs: 1000 })
      .catch((err: unknown) => err)
    expect(isSandboxNotStarted(failure)).toBe(true)
    expect(storage.values.size).toBe(0)
  })

  it('reports a running container it could not give a new timeout as that, not as one that did not start', async () => {
    const container = makeContainer()
    const sandbox = sandboxOn(container)
    await sandbox.start({ inactivityTimeoutMs: 1000 })
    container.failTimeout = true
    const failure = await sandbox.start({ inactivityTimeoutMs: 2000 }).catch((err: unknown) => err)
    expect(failure).toMatchObject({ message: 'timeout refused' })
    expect(isSandboxNotStarted(failure)).toBe(false)
    // Still not one to leave running without its timeout.
    expect(container.running).toBe(false)
  })

  it('fails a start the platform brings no container up for, and leaves nothing behind', async () => {
    // Past the number of containers allowed at once the platform refuses, after `start()` returned.
    const container = makeContainer()
    container.refused = 'Maximum number of running container instances exceeded'
    const start = sandboxOn(container).start({ inactivityTimeoutMs: 1000 })
    await expect(start).rejects.toThrow(/^Sandbox container could not start: Maximum number/)
    expect(isSandboxNotStarted(await start.catch((err: unknown) => err))).toBe(true)
    expect(container.running).toBe(false)
  })

  it('never leaves a container running that it could not give a timeout', async () => {
    // Without the timeout nothing but our own clean-up would ever stop it.
    const container = makeContainer()
    container.failTimeout = true
    await expect(sandboxOn(container).start({ inactivityTimeoutMs: 1000 })).rejects.toThrow(
      'Sandbox container could not start: timeout refused',
    )
    expect(container.running).toBe(false)
    expect(container.destroyed).toBe(1)
  })

  it('refuses every call but start on a sandbox with no running container, and starts none', async () => {
    // What a read arriving after a stop meets: it once started a fresh
    // container that nothing stopped.
    const container = makeContainer()
    const sandbox = sandboxOn(container)
    const calls: (() => Promise<unknown>)[] = [
      () => sandbox.exec('echo hi'),
      () => sandbox.writeFile('/workspace/a', 'x'),
      () => sandbox.readFile('/workspace/a'),
      () => sandbox.startProcess('sleep 1', { processId: 'p' }),
      () => sandbox.getProcess('p'),
      () => sandbox.listProcesses(),
      () => sandbox.killProcess('p'),
      () => sandbox.getProcessLogs('p'),
      () => sandbox.waitForPort(8787, { timeout: 1000 }),
      () => sandbox.containerFetch('http://localhost/', {}, 8787),
    ]
    for (const call of calls) {
      const failure = await call().catch((err: unknown) => err)
      expect(isSandboxNotRunning(failure)).toBe(true)
    }
    expect(container.starts).toEqual([])
    expect(container.execs).toEqual([])
  })

  it('reports a call the container stopped under as a sandbox that is not running', async () => {
    const container = makeContainer()
    const sandbox = sandboxOn(container)
    await sandbox.start({ inactivityTimeoutMs: 1000 })
    container.exec = async () => {
      container.running = false
      throw new Error('Network connection lost')
    }
    await expect(sandbox.exec('npm install')).rejects.toThrow(SANDBOX_NOT_RUNNING)
  })

  it('stops the container and forgets the sandbox on destroy, as often as it is asked', async () => {
    const container = makeContainer()
    const storage = makeStorage()
    const sandbox = sandboxOn(container, storage)
    await sandbox.start({ inactivityTimeoutMs: 1000 })
    await sandbox.destroy()
    await sandbox.destroy()
    expect(container.destroyed).toBe(1)
    expect(storage.values.size).toBe(0)
  })

  it('forgets the sandbox even when the container will not confirm it stopped', async () => {
    const container = makeContainer()
    const storage = makeStorage()
    const sandbox = sandboxOn(container, storage)
    await sandbox.start({ inactivityTimeoutMs: 1000 })
    container.failDestroy = true
    await expect(sandbox.destroy()).rejects.toThrow('destroy refused')
    expect(storage.values.size).toBe(0)
  })

  describe('after its Durable Object restarts', () => {
    it('gives a container found running its timeout back', async () => {
      // The platform forgets it on a restart; a container without one is
      // stopped as soon as the object goes quiet, under a live session.
      const container = makeContainer()
      const storage = makeStorage()
      await sandboxOn(container, storage).start({ inactivityTimeoutMs: 360_000 })
      container.timeouts.length = 0

      await sandboxOn(container, storage).restore()
      expect(container.timeouts).toEqual([360_000])
    })

    it('still answers, destroy included, when the timeout cannot be given back', async () => {
      const container = makeContainer()
      const storage = makeStorage()
      await sandboxOn(container, storage).start({ inactivityTimeoutMs: 360_000 })
      container.failTimeout = true
      const sandbox = sandboxOn(container, storage)
      await expect(sandbox.restore()).resolves.toBeUndefined()
      await sandbox.destroy()
      expect(container.running).toBe(false)
    })

    it('leaves a sandbox with no running container alone', async () => {
      const container = makeContainer()
      const storage = makeStorage()
      storage.values.set('inactivityTimeoutMs', 360_000)
      await sandboxOn(container, storage).restore()
      expect(container.timeouts).toEqual([])
      expect(container.starts).toEqual([])
    })
  })

  describe('exec', () => {
    async function started(reply?: (argv: string[]) => Reply) {
      const container = makeContainer(reply)
      const sandbox = sandboxOn(container)
      await sandbox.start({ inactivityTimeoutMs: 1000 })
      return { container, sandbox }
    }

    it('runs the command line with bash, in the workspace, with a home', async () => {
      const { container, sandbox } = await started(() => ({ stdout: 'out', stderr: 'err' }))
      const result = await sandbox.exec('npm install && echo "$A"', { env: { A: '1' } })
      expect(result).toEqual({ success: true, exitCode: 0, stdout: 'out', stderr: 'err' })
      expect(container.execs[0]).toEqual({
        // One argument: nothing of the command line is split or expanded on the way.
        argv: ['bash', '-c', 'npm install && echo "$A"'],
        options: { cwd: '/workspace', env: { HOME: '/root', A: '1' } },
      })
    })

    it('reports a failing command without throwing', async () => {
      const { sandbox } = await started(() => ({ exitCode: 2, stderr: 'no' }))
      expect(await sandbox.exec('false')).toMatchObject({ success: false, exitCode: 2 })
    })

    describe('with a time limit', () => {
      afterEach(() => {
        vi.useRealTimers()
      })

      it.each([124, 137])('fails a command stopped at its limit (exit %i)', async (exitCode) => {
        vi.useFakeTimers({ toFake: ['Date'] })
        const { container, sandbox } = await started(() => {
          vi.advanceTimersByTime(2_000)
          return { exitCode }
        })
        await expect(sandbox.exec('sleep 60', { timeout: 1500 })).rejects.toThrow(
          'Command timed out after 2s',
        )
        expect(container.execs[0]!.argv.slice(0, 3)).toEqual(['timeout', '--kill-after=5', '2'])
      })

      it('reports a command that ended early with the same code as its own failure', async () => {
        // An install the kernel killed for memory exits 137 in seconds: what
        // it wrote says why, and "timed out" would hide it.
        vi.useFakeTimers({ toFake: ['Date'] })
        const { sandbox } = await started(() => {
          vi.advanceTimersByTime(500)
          return { exitCode: 137, stderr: 'Killed' }
        })
        expect(await sandbox.exec('npm install', { timeout: 120_000 })).toEqual({
          success: false,
          exitCode: 137,
          stdout: '',
          stderr: 'Killed',
        })
      })
    })

    it('hands output on as it arrives, and still returns all of it', async () => {
      const { sandbox } = await started(() => ({ stdout: 'building', stderr: 'warn' }))
      const seen: string[] = []
      const result = await sandbox.exec('wrangler deploy', {
        onOutput: (stream, data) => {
          seen.push(`${stream}:${data}`)
        },
      })
      expect(seen.sort()).toEqual(['stderr:warn', 'stdout:building'])
      expect(result).toMatchObject({ success: true, stdout: 'building', stderr: 'warn' })
    })

    it('runs a command to its end when whoever listens to its output fails', async () => {
      // A deploy's progress goes to a caller that may be gone; the upload must not stop for it.
      const { sandbox } = await started(() => ({ stdout: 'uploaded', stderr: 'warn' }))
      const result = await sandbox.exec('wrangler deploy', {
        onOutput: () => {
          throw new Error('listener gone')
        },
      })
      expect(result).toEqual({ success: true, exitCode: 0, stdout: 'uploaded', stderr: 'warn' })
    })
  })

  describe('processes', () => {
    it('keeps a process id out of the command line it builds', async () => {
      // An id is a directory name handed to a shell as an argument.
      const container = makeContainer()
      const sandbox = sandboxOn(container)
      await sandbox.start({ inactivityTimeoutMs: 1000 })
      for (const id of ['../x', 'a b', 'a;rm -rf /', '', 'a/b', '$(id)']) {
        await expect(sandbox.startProcess('true', { processId: id })).rejects.toThrow(
          'A process id may hold',
        )
        await expect(sandbox.getProcessLogs(id)).rejects.toThrow('A process id may hold')
      }
      expect(container.execs).toEqual([])
    })

    it('starts a process detached, under its own directory, and refuses an id in use', async () => {
      let made = 0
      const container = makeContainer((argv) => {
        if (argv[2]?.startsWith('mkdir')) return { exitCode: made++ ? 1 : 0 }
        return { stdout: 'running\n' }
      })
      const sandbox = sandboxOn(container)
      await sandbox.start({ inactivityTimeoutMs: 1000 })
      await sandbox.startProcess('npx wrangler dev', { processId: 'wrangler-dev-1', cwd: '/w' })
      const launch = container.execs[1]!
      expect(launch.argv.slice(3)).toEqual([
        'sh',
        '/var/lib/awaitstep/processes/wrangler-dev-1',
        'bash',
        '-c',
        'npx wrangler dev',
      ])
      // Not piped: a process tied to the call's streams ends with the call.
      expect(launch.options).toMatchObject({ cwd: '/w', stdout: 'ignore', stderr: 'ignore' })
      await expect(sandbox.startProcess('true', { processId: 'wrangler-dev-1' })).rejects.toThrow(
        'A process already uses that id',
      )
    })

    it('reads what each process is doing, and null for one that was never started', async () => {
      const container = makeContainer((argv) => {
        const dir = argv.at(-1)!
        if (dir.endsWith('/processes')) return { stdout: 'a running\nb exited\nc starting\n\n' }
        return { stdout: dir.endsWith('/gone') ? 'missing\n' : 'exited\n' }
      })
      const sandbox = sandboxOn(container)
      await sandbox.start({ inactivityTimeoutMs: 1000 })
      expect(await sandbox.getProcess('gone')).toBeNull()
      expect(await sandbox.getProcess('done')).toEqual({ id: 'done', status: 'exited' })
      expect(await sandbox.listProcesses()).toEqual([
        { id: 'a', status: 'running' },
        { id: 'b', status: 'exited' },
        { id: 'c', status: 'starting' },
      ])
    })

    it('reads no more than a fixed size of a process’s logs, and says when more was left out', async () => {
      // The files are the container's to fill; whole, one read could be gigabytes.
      const container = makeContainer(() => ({ exitCode: 4, stdout: 'start\n', stderr: '' }))
      const sandbox = sandboxOn(container)
      await sandbox.start({ inactivityTimeoutMs: 1000 })
      expect(await sandbox.getProcessLogs('w')).toEqual({
        stdout: 'start\n',
        stderr: '',
        truncated: true,
      })
      expect(container.execs[0]!.argv.at(-1)).toBe(`${2 * 1024 * 1024}`)
    })

    it.each([
      ['a port', () => ({ port: '80; id' as unknown as number, timeout: 1000 })],
      ['a port', () => ({ port: 70_000, timeout: 1000 })],
      ['a time limit', () => ({ port: 8787, timeout: 'x[$(id)]' as unknown as number })],
    ])('hands a shell nothing but %s it has checked', async (_, input) => {
      const container = makeContainer()
      const sandbox = sandboxOn(container)
      await sandbox.start({ inactivityTimeoutMs: 1000 })
      const { port, timeout } = input()
      await expect(sandbox.waitForPort(port, { timeout })).rejects.toThrow(/^Not a /)
      await expect(
        sandbox.exec('true', { timeout: 'x[$(id)]' as unknown as number }),
      ).rejects.toThrow('Not a time limit')
      expect(container.execs).toEqual([])
    })

    it.each([
      [3, 'The process exited before port 8787 opened'],
      [4, 'Port 8787 did not open within 90s'],
    ])('fails the wait for a port that will not open (exit %i)', async (exitCode, message) => {
      const container = makeContainer(() => ({ exitCode }))
      const sandbox = sandboxOn(container)
      await sandbox.start({ inactivityTimeoutMs: 1000 })
      await expect(sandbox.waitForPort(8787, { timeout: 90_000, processId: 'w' })).rejects.toThrow(
        message,
      )
    })
  })
})

describe('sandbox settings', () => {
  it.each([
    ['5m', 300_000],
    ['90s', 90_000],
    ['1h', 3_600_000],
    [' 2m ', 120_000],
    ['300', 300_000],
    ['0m', 7],
    ['soon', 7],
    ['5 minutes', 7],
    [undefined, 7],
  ])('reads %j as a duration', (value, expected) => {
    expect(durationMs(value, 7)).toBe(expected)
  })
})
