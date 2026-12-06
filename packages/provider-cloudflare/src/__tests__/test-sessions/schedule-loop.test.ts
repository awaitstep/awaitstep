import { describe, it, expect, afterEach } from 'vitest'
import { createServer, type Server } from 'node:http'
import { spawn } from 'node:child_process'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import type { AddressInfo } from 'node:net'
import {
  SCHEDULE_CURRENT_PATH,
  SCHEDULE_DIR,
  SCHEDULE_FIRES_PATH,
  SCHEDULE_LATE_MS,
  SCHEDULE_LOOP_PATH,
  SCHEDULE_LOOP_SOURCE,
  scheduleLoopArgs,
  scheduleLoopFires,
} from '../../test-sessions/schedule-loop.js'

describe('scheduleLoopFires', () => {
  it('names each schedule timezone first, oldest fire first', () => {
    expect(
      scheduleLoopFires([
        { at: 2000, cron: '0 9 * * *', timezone: 'Europe/Berlin' },
        { at: 1000, cron: '*/5 * * * *', timezone: 'UTC' },
      ]),
    ).toEqual([
      { at: 1000, name: 'UTC */5 * * * *' },
      { at: 2000, name: 'Europe/Berlin 0 9 * * *' },
    ])
  })
})

describe('the schedule loop', () => {
  let server: Server | undefined
  let dir: string | undefined

  afterEach(async () => {
    await new Promise((resolve) => (server ? server.close(resolve) : resolve(null)))
    if (dir) await rm(dir, { recursive: true, force: true })
    server = undefined
    dir = undefined
  })

  /** Runs the loop over these fires against a server that records each request. */
  async function runLoop(
    fires: { at: number; name: string }[],
    options: { current?: string; generation?: string; onRequest?: () => Promise<void> } = {},
  ) {
    const requests: string[] = []
    server = createServer((request, response) => {
      requests.push(request.url ?? '')
      void (options.onRequest?.() ?? Promise.resolve()).then(() => response.end('ok'))
    })
    await new Promise<void>((resolve) => server!.listen(0, 'localhost', resolve))
    const { port } = server.address() as AddressInfo
    dir = await mkdtemp(join(tmpdir(), 'schedule-loop-'))
    await mkdir(join(dir, SCHEDULE_DIR))
    await writeFile(join(dir, SCHEDULE_LOOP_PATH), SCHEDULE_LOOP_SOURCE)
    await writeFile(join(dir, SCHEDULE_FIRES_PATH), JSON.stringify(fires))
    await writeFile(join(dir, SCHEDULE_CURRENT_PATH), options.current ?? 'g-1')
    const args = scheduleLoopArgs({
      host: 'localhost',
      port,
      generation: options.generation ?? 'g-1',
    })
    const child = spawn(process.execPath, [SCHEDULE_LOOP_PATH, ...args], {
      cwd: dir,
      stdio: ['ignore', 'pipe', 'pipe'],
    })
    let output = ''
    child.stdout.on('data', (chunk) => (output += chunk))
    const code = await new Promise((resolve) => child.on('exit', resolve))
    return { requests, output, code }
  }

  const cronOf = (url: string) => new URL(url, 'http://x').searchParams.get('cron')

  it('runs each due schedule by name at its time, and skips one long missed', async () => {
    const now = Date.now()
    const { requests, output, code } = await runLoop([
      { at: now - SCHEDULE_LATE_MS - 60_000, name: 'UTC 0 0 * * *' },
      { at: now + 100, name: 'Europe/Berlin 0 9 * * *' },
      { at: now + 200, name: 'UTC */1 * * * *' },
    ])
    expect(code).toBe(0)
    expect(requests.map(cronOf)).toEqual(['Europe/Berlin 0 9 * * *', 'UTC */1 * * * *'])
    const first = new URL(requests[0]!, 'http://x')
    expect(first.pathname).toBe('/cdn-cgi/local/scheduled')
    expect(first.searchParams.get('time')).toBe(String(now + 100))
    // The worker reports each run; the loop says nothing of one that reached it.
    expect(output).toBe('')
  })

  it('says when a fire never reached the schedule, and not when the run itself failed', async () => {
    const now = Date.now()
    const statuses = [404, 500]
    const errors: string[] = []
    server = createServer((request, response) => {
      response.statusCode = statuses.shift() ?? 200
      response.end()
    })
    await new Promise<void>((resolve) => server!.listen(0, 'localhost', resolve))
    const { port } = server.address() as AddressInfo
    dir = await mkdtemp(join(tmpdir(), 'schedule-loop-'))
    await mkdir(join(dir, SCHEDULE_DIR))
    await writeFile(join(dir, SCHEDULE_LOOP_PATH), SCHEDULE_LOOP_SOURCE)
    await writeFile(
      join(dir, SCHEDULE_FIRES_PATH),
      JSON.stringify([
        { at: now + 100, name: 'UTC 1 * * * *' },
        { at: now + 200, name: 'UTC 2 * * * *' },
      ]),
    )
    await writeFile(join(dir, SCHEDULE_CURRENT_PATH), 'g-1')
    const child = spawn(
      process.execPath,
      [SCHEDULE_LOOP_PATH, ...scheduleLoopArgs({ host: 'localhost', port, generation: 'g-1' })],
      { cwd: dir, stdio: ['ignore', 'pipe', 'pipe'] },
    )
    child.stderr.on('data', (chunk) => errors.push(String(chunk)))
    await new Promise((resolve) => child.on('exit', resolve))
    expect(errors.join('').trim()).toBe('Schedule UTC 1 * * * * could not run (404)')
  })

  it('fires nothing once another Start (or a Stop) took over', async () => {
    const { requests, code } = await runLoop([{ at: Date.now() + 100, name: 'UTC * * * * *' }], {
      current: 'g-2',
    })
    expect(code).toBe(0)
    expect(requests).toEqual([])
  })

  it('does not hold the next fire back for a slow one', async () => {
    const now = Date.now()
    let release: () => void = () => {}
    const slow = new Promise<void>((resolve) => (release = resolve))
    let first = true
    const run = runLoop(
      [
        { at: now + 100, name: 'UTC 1 * * * *' },
        { at: now + 300, name: 'UTC 2 * * * *' },
      ],
      {
        onRequest: async () => {
          if (!first) return release()
          first = false
          await slow
        },
      },
    )
    const { requests } = await run
    expect(requests.map(cronOf)).toEqual(['UTC 1 * * * *', 'UTC 2 * * * *'])
  })

  it('says one fixed line, no stack or host path, when its fire times can’t be read', async () => {
    dir = await mkdtemp(join(tmpdir(), 'schedule-loop-'))
    await mkdir(join(dir, SCHEDULE_DIR))
    await writeFile(join(dir, SCHEDULE_LOOP_PATH), SCHEDULE_LOOP_SOURCE)
    await writeFile(join(dir, SCHEDULE_FIRES_PATH), '{not json')
    const args = scheduleLoopArgs({ host: 'localhost', port: 1, generation: 'g-1' })
    const child = spawn(process.execPath, [SCHEDULE_LOOP_PATH, ...args], {
      cwd: dir,
      stdio: ['ignore', 'pipe', 'pipe'],
    })
    let errors = ''
    child.stderr.on('data', (chunk) => (errors += chunk))
    const code = await new Promise((resolve) => child.on('exit', resolve))
    expect(code).toBe(1)
    expect(errors.trim()).toBe('Schedules could not start: their times could not be read.')
  })
})
