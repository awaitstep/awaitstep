import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { mkdtemp, writeFile, mkdir, rm, access } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import type { ChildProcess } from 'node:child_process'

const listening = new Set<number>()
const killedPorts: number[] = []

vi.mock('../../local-dev.js', () => ({
  isPortListening: (port: number) => Promise.resolve(listening.has(port)),
  killPort: (port: number) => {
    killedPorts.push(port)
    return Promise.resolve()
  },
}))

const { NodeTestSessionRunner, TEST_SESSION_PORT_RANGE, releaseClaimedPorts } =
  await import('../../test-sessions/node-runner.js')

const NO_SUCH_GROUP = 2 ** 30

describe('NodeTestSessionRunner', () => {
  beforeEach(() => {
    listening.clear()
    killedPorts.length = 0
    releaseClaimedPorts()
  })

  it('gives each session its own workspace directory', () => {
    const runner = new NodeTestSessionRunner()
    const first = runner.containerId('s-1')
    const second = runner.containerId('s-2')
    expect(first).not.toBe(second)
    expect(first).toContain('awaitstep-test-sessions')
  })

  describe('port allocation', () => {
    // Exercised through start()'s failure path: several sessions run at once,
    // so unlike local dev there is no single fixed port to take.
    async function allocate(runner: InstanceType<typeof NodeTestSessionRunner>) {
      // @ts-expect-error reaching the private allocator; spawning a real
      // wrangler just to observe which port it picked would be a worse test.
      return runner.claimPort() as Promise<number>
    }

    it('takes the first free port in the range', async () => {
      const runner = new NodeTestSessionRunner()
      expect(await allocate(runner)).toBe(TEST_SESSION_PORT_RANGE.from)
    })

    it('never hands the same port to two overlapping starts', async () => {
      // Choosing a port and binding it are not one step: without a claim the
      // second start finds the first's worker, calls it ready, and sends its
      // triggers to someone else's workflow.
      const runner = new NodeTestSessionRunner()
      const first = await allocate(runner)
      const second = await allocate(runner)
      expect(second).not.toBe(first)
    })

    it('skips ports already in use', async () => {
      listening.add(TEST_SESSION_PORT_RANGE.from)
      listening.add(TEST_SESSION_PORT_RANGE.from + 1)
      const runner = new NodeTestSessionRunner()
      expect(await allocate(runner)).toBe(TEST_SESSION_PORT_RANGE.from + 2)
    })

    it('refuses rather than colliding when the range is full', async () => {
      const portRange = { from: 9000, to: 9001 }
      listening.add(9000)
      listening.add(9001)
      const runner = new NodeTestSessionRunner({ portRange })
      await expect(allocate(runner)).rejects.toThrow(/No free port/)
    })
  })

  describe('logs', () => {
    let dir: string

    beforeEach(async () => {
      dir = await mkdtemp(join(tmpdir(), 'awaitstep-node-runner-'))
    })

    afterEach(async () => {
      await rm(dir, { recursive: true, force: true })
    })

    it('reads the session log file and pages it', async () => {
      // One JSON object per line, as the runner appends them.
      await writeFile(
        join(dir, 'output.log'),
        [
          JSON.stringify({
            timestamp: 1,
            stream: 'stdout',
            text: 'Ready on http://localhost:8800',
          }),
          JSON.stringify({ timestamp: 2, stream: 'stderr', text: 'warn' }),
          '',
        ].join('\n'),
        'utf-8',
      )
      const runner = new NodeTestSessionRunner()
      const handle = { sessionId: 's', containerId: dir, processId: '1', port: 8800 }

      const page = await runner.logs(handle)
      expect(page.entries.map((e) => e.text)).toEqual(['Ready on http://localhost:8800', 'warn'])
      expect((await runner.logs(handle, page.cursor)).entries).toEqual([])
    })

    it('reports nothing rather than failing when the session has written none', async () => {
      // The file appears only once the child produces output; a poll that
      // arrives first must not error.
      const runner = new NodeTestSessionRunner()
      const page = await runner.logs({
        sessionId: 's',
        containerId: join(dir, 'missing'),
        processId: '1',
        port: 8800,
      })
      expect(page).toEqual({ entries: [], cursor: '0' })
    })
  })

  it.each(['trigger', 'instanceStatus', 'sendEvent', 'terminate'] as const)(
    '%s is refused once the worker is gone: its port may be another session’s',
    async (method) => {
      const fetchMock = vi.fn()
      vi.stubGlobal('fetch', fetchMock)
      const runner = new NodeTestSessionRunner()
      const handle = { sessionId: 'crashed', containerId: '/tmp/s', processId: '1', port: 8800 }
      const call = runner[method] as (...args: unknown[]) => Promise<unknown>
      await expect(call.call(runner, handle, 'inst-1', 'approval', {})).rejects.toMatchObject({
        status: 410,
      })
      expect(await runner.isLive(handle)).toBe(false)
      expect(fetchMock).not.toHaveBeenCalled()
      vi.unstubAllGlobals()
    },
  )

  it('a stop leaves the port claim of the start that was given its port next', async () => {
    const runner = new NodeTestSessionRunner({ portRange: { from: 8800, to: 8801 } })
    // @ts-expect-error reaching the private allocator
    const claim = () => runner.claimPort() as Promise<number>
    expect(await claim()).toBe(8800)
    await runner.stop({
      sessionId: 'ended',
      containerId: join(tmpdir(), 'awaitstep-none'),
      processId: '1',
      port: 8800,
    })
    expect(await claim()).toBe(8801)
  })

  describe('sendEvent', () => {
    afterEach(() => {
      vi.unstubAllGlobals()
    })

    it('posts the worker’s own send-event request to the session’s port', async () => {
      const fetchMock = vi.fn(async () => Response.json({ ok: true }))
      vi.stubGlobal('fetch', fetchMock)
      const runner = new NodeTestSessionRunner()
      // @ts-expect-error seeding the private group map, as start() would
      runner.groups.set('s', NO_SUCH_GROUP)
      const result = await runner.sendEvent(
        { sessionId: 's', containerId: '/tmp/s', processId: '1', port: 8790 },
        'inst-1',
        'approval',
        { ok: true },
      )
      expect(result).toEqual({ status: 200, body: { ok: true } })
      const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit]
      expect(url).toBe('http://localhost:8790/')
      expect(JSON.parse(init.body as string)).toEqual({
        action: 'send-event',
        instanceId: 'inst-1',
        type: 'approval',
        payload: { ok: true },
      })
    })
  })

  describe('stop', () => {
    it('stops the process group and removes the workspace', async () => {
      const dir = await mkdtemp(join(tmpdir(), 'awaitstep-node-runner-'))
      await mkdir(join(dir, 'nested'), { recursive: true })
      const runner = new NodeTestSessionRunner()

      await runner.stop({ sessionId: 's', containerId: dir, processId: '0', port: 8800 })

      // Never by port: ports are reused, so a late stop would kill whichever
      // session now holds it — and the port-killer's macOS path can match the
      // API's own connections and SIGKILL the API.
      expect(killedPorts).toEqual([])
      await expect(access(dir)).rejects.toThrow()
    })

    it('leaves alone a process it did not start, whatever the handle says', async () => {
      const kill = vi.spyOn(process, 'kill').mockReturnValue(true)
      try {
        await new NodeTestSessionRunner().stop({
          sessionId: 'from-before-a-restart',
          containerId: join(tmpdir(), 'awaitstep-none'),
          processId: '4242',
          port: 8800,
        })
        expect(kill).not.toHaveBeenCalled()
      } finally {
        kill.mockRestore()
      }
    })

    it('copes with a session that never started', async () => {
      const runner = new NodeTestSessionRunner()
      // No pid and no port: what the reaper holds for a reservation whose
      // start never reported back.
      await expect(
        runner.stop({ sessionId: 's', containerId: join(tmpdir(), 'awaitstep-none') }),
      ).resolves.toBeUndefined()
      expect(killedPorts).toEqual([])
    })
  })

  describe('schedules', () => {
    let dir: string
    beforeEach(async () => {
      dir = await mkdtemp(join(tmpdir(), 'node-schedules-'))
    })
    afterEach(async () => {
      await rm(dir, { recursive: true, force: true })
    })

    async function scheduledServer(status = 200) {
      const crons: string[] = []
      const server = createServer((request, response) => {
        crons.push(new URL(request.url ?? '', 'http://x').searchParams.get('cron') ?? '')
        response.statusCode = status
        response.end('ok')
      })
      await new Promise<void>((resolve) => server.listen(0, 'localhost', resolve))
      return { server, crons, port: (server.address() as AddressInfo).port }
    }

    /** A runner that started this session itself: it holds the session's token. */
    function runnerWith(...sessionIds: string[]) {
      const runner = new NodeTestSessionRunner()
      // A group id above any the system gives out: a stop finds nothing there.
      // @ts-expect-error seeding the private group map, as start() would
      for (const id of sessionIds) runner.groups.set(id, NO_SUCH_GROUP)
      return runner
    }

    const loopOf = (runner: InstanceType<typeof NodeTestSessionRunner>, id: string) =>
      // @ts-expect-error reading the private loop map: the process is the behaviour under test
      runner.scheduleLoops.get(id) as ChildProcess | undefined

    it('fires a due schedule at the session, and says in Output when it never reached it', async () => {
      const { server, crons, port } = await scheduledServer(404)
      const runner = runnerWith('s-1')
      const handle = { sessionId: 's-1', containerId: dir, processId: '', port }
      await runner.startSchedules(handle, [
        { at: Date.now() + 100, cron: '*/1 * * * *', timezone: 'UTC' },
      ])
      await vi.waitFor(() => expect(crons).toEqual(['UTC */1 * * * *']), { timeout: 3000 })
      await vi.waitFor(
        async () => {
          const logs = await runner.logs(handle)
          expect(logs.entries).toContainEqual(
            expect.objectContaining({
              stream: 'stderr',
              text: 'Schedule UTC */1 * * * * could not run (404)',
            }),
          )
        },
        { timeout: 3000 },
      )
      await runner.stopSchedules(handle)
      server.close()
    })

    const later = [{ at: Date.now() + 3_600_000, cron: '0 9 * * *', timezone: 'UTC' }]
    const exitOf = (child: ChildProcess) => new Promise((resolve) => child.once('exit', resolve))

    it('a second Start ends the first loop, one after the other or at once', async () => {
      const runner = runnerWith('s-3')
      const handle = { sessionId: 's-3', containerId: dir, processId: '', port: 1 }
      await runner.startSchedules(handle, later)
      const first = loopOf(runner, 's-3')!
      const firstExit = exitOf(first)
      await runner.startSchedules(handle, later)
      await firstExit
      const second = loopOf(runner, 's-3')!
      expect(second).not.toBe(first)

      const secondExit = exitOf(second)
      await Promise.all([
        runner.startSchedules(handle, later),
        runner.startSchedules(handle, later),
      ])
      await secondExit
      // One registered; the other was ended, or ends itself at its first check.
      const kept = loopOf(runner, 's-3')!
      await runner.stopSchedules(handle)
      await exitOf(kept)
      expect(loopOf(runner, 's-3')).toBeUndefined()
    })

    it('refuses a session it did not start (one from before a restart)', async () => {
      const runner = new NodeTestSessionRunner()
      const handle = { sessionId: 's-5', containerId: dir, processId: '', port: 1 }
      await expect(runner.startSchedules(handle, later)).rejects.toMatchObject({ status: 410 })
      expect(loopOf(runner, 's-5')).toBeUndefined()
    })

    it('refuses a workspace a stop already removed, rather than making it again', async () => {
      const runner = runnerWith('s-4')
      const gone = join(dir, 'gone')
      const handle = { sessionId: 's-4', containerId: gone, processId: '', port: 1 }
      await expect(runner.startSchedules(handle, later)).rejects.toMatchObject({ status: 410 })
      await expect(access(gone)).rejects.toThrow()
    })

    it.each(['stopSchedules', 'stop'] as const)('%s ends a waiting loop', async (method) => {
      const runner = runnerWith('s-2')
      const handle = { sessionId: 's-2', containerId: dir, processId: '', port: 1 }
      await runner.startSchedules(handle, [
        { at: Date.now() + 3_600_000, cron: '0 9 * * *', timezone: 'UTC' },
      ])
      const loop = loopOf(runner, 's-2')!
      const exited = new Promise((resolve) => loop.once('exit', resolve))
      await runner[method](handle)
      await exited
      expect(loopOf(runner, 's-2')).toBeUndefined()
    })
  })
})
