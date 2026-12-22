import { EventEmitter, once } from 'node:events'
import { spawn, type ChildProcess } from 'node:child_process'
import { existsSync, mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { endProcessGroup, watchProcessGroup } from '../process-groups.js'

function fakeChild(pid: number | undefined) {
  return Object.assign(new EventEmitter(), { pid }) as unknown as ChildProcess
}

/** Ignores SIGTERM, and so does the process it starts: a stuck `wrangler dev`. */
const STUBBORN = `
  process.on('SIGTERM', () => {})
  setInterval(() => {}, 1000)
  if (!process.argv[1]) {
    require('node:child_process').spawn(process.execPath, ['-e', process.env.SELF, 'inner'], { stdio: 'inherit' })
  } else console.log('ready')
`

/** A process that watches a stubborn group and exits on SIGTERM, as the API does. */
const HOST = `
  import { spawn } from 'node:child_process'
  import { registerHooks } from 'node:module'
  // The sources import each other as the .js files they are built to.
  registerHooks({
    resolve: (name, context, next) =>
      next(name.startsWith('.') ? name.replace(/\\.js$/, '.ts') : name, context),
  })
  const { holdWorkspace, watchProcessGroup } = await import(process.env.MODULE)
  const child = spawn(process.execPath, ['-e', process.env.SELF], {
    detached: true,
    stdio: ['ignore', 'pipe', 'ignore'],
  })
  holdWorkspace(process.env.WORKSPACE)
  watchProcessGroup(child)
  process.on('SIGTERM', () => process.exit(0))
  child.stdout.once('data', () => console.log(child.pid))
`

const started: number[] = []

async function startStubborn(): Promise<ChildProcess & { pid: number }> {
  const child = spawn(process.execPath, ['-e', STUBBORN], {
    detached: true,
    stdio: ['ignore', 'pipe', 'ignore'],
    env: { SELF: STUBBORN },
  })
  started.push(child.pid!)
  await once(child.stdout!, 'data')
  return child as ChildProcess & { pid: number }
}

function isRunning(group: number): boolean {
  try {
    process.kill(-group, 0)
    return true
  } catch {
    return false
  }
}

async function gone(group: number): Promise<boolean> {
  for (let i = 0; i < 100 && isRunning(group); i++) await new Promise((r) => setTimeout(r, 20))
  return !isRunning(group)
}

afterEach(() => {
  for (const pid of started.splice(0)) {
    try {
      process.kill(-pid, 'SIGKILL')
    } catch {
      // Already gone.
    }
  }
})

describe('watchProcessGroup', () => {
  it('reports the group from the spawn, and when the child exits on its own stops it and forgets it once it is gone', async () => {
    const calls: string[] = []
    const child = fakeChild(4242)
    let ended = () => {}
    const watcher = {
      started: (pid: number) => calls.push(`started ${pid}`),
      stopped: (pid: number) => calls.push(`stopped ${pid}`),
    }
    watchProcessGroup(child, watcher, (pid) => {
      calls.push(`ended ${pid}`)
      return new Promise((resolve) => (ended = resolve))
    })
    expect(calls).toEqual(['started 4242'])
    child.emit('exit', 1, null)
    await Promise.resolve()
    expect(calls).toEqual(['started 4242', 'ended 4242'])
    ended()
    await new Promise((resolve) => setImmediate(resolve))
    expect(calls).toEqual(['started 4242', 'ended 4242', 'stopped 4242'])
  })

  it('reports nothing for a child that never got a process', () => {
    const calls: string[] = []
    watchProcessGroup(
      fakeChild(undefined),
      { started: () => calls.push('started'), stopped: () => calls.push('stopped') },
      async () => void calls.push('ended'),
    )
    expect(calls).toEqual([])
  })
})

describe.skipIf(process.platform === 'win32')('a group that ignores SIGTERM', () => {
  it('is killed, with what it started, once its grace is over', async () => {
    const child = await startStubborn()
    await endProcessGroup(child.pid, 200)
    expect(isRunning(child.pid)).toBe(false)
  })

  it('is killed when the process watching it exits, and its workspace removed', async () => {
    const workspace = mkdtempSync(join(tmpdir(), 'awaitstep-group-'))
    const host = spawn(
      process.execPath,
      ['--experimental-strip-types', '--input-type=module', '-e', HOST],
      {
        stdio: ['ignore', 'pipe', 'inherit'],
        env: {
          SELF: STUBBORN,
          WORKSPACE: workspace,
          MODULE: new URL('../process-groups.ts', import.meta.url).href,
        },
      },
    )
    const [printed] = (await once(host.stdout!, 'data')) as [Buffer]
    const group = Number(printed.toString())
    started.push(group)
    expect(isRunning(group)).toBe(true)

    host.kill('SIGTERM')
    await once(host, 'exit')

    expect(await gone(group)).toBe(true)
    expect(existsSync(workspace)).toBe(false)
  })
})
