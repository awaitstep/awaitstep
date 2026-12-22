import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { existsSync } from 'node:fs'
import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  LOCAL_DEV_DIR,
  SESSIONS_DIR,
  endLeftoverGroups,
  leftoverGroups,
  workspaceArgs,
} from '../leftover-groups.js'

const NODE = '/usr/local/bin/node'
const session = `${NODE} /x/wrangler.js dev --port 8800 ${workspaceArgs(join(SESSIONS_DIR, 's')).join(' ')}`
const localDev = `${NODE} /x/wrangler.js dev --port 8787 ${workspaceArgs(LOCAL_DEV_DIR).join(' ')}`

const list = (...rows: [pid: number, parent: number, group: number, command: string][]) =>
  rows.map((row) => row.join(' ')).join('\n')

describe('leftoverGroups', () => {
  it('finds a session and local dev whose API is gone', () => {
    expect(leftoverGroups(list([500, 1, 500, session], [501, 500, 500, session]))).toEqual([
      { group: 500, workspace: join(SESSIONS_DIR, 's') },
    ])
    expect(leftoverGroups(list([600, 1, 600, localDev]))).toEqual([
      { group: 600, workspace: LOCAL_DEV_DIR },
    ])
    // Adopted by something other than process 1, as under a systemd user session.
    const adopter = list([90, 1, 90, '/usr/lib/systemd/systemd --user'], [500, 90, 500, session])
    expect(leftoverGroups(adopter)).toEqual([{ group: 500, workspace: join(SESSIONS_DIR, 's') }])
  })

  it('finds one whose Node has a versioned name, or a space in its path', () => {
    for (const node of ['/usr/bin/node-22', '/Users/x/Library/Application Support/node']) {
      const listing = list([500, 1, 500, session.replace(NODE, node)])
      expect(leftoverGroups(listing)).toHaveLength(1)
    }
  })

  it.each([
    [
      'one whose API runs under a name of its own',
      list([400, 1, 400, 'awaitstep-api'], [500, 400, 500, session]),
    ],
    [
      'one that names a directory outside ours',
      list([500, 1, 500, session.replace(join(SESSIONS_DIR, 's'), join(SESSIONS_DIR, '..', 'x'))]),
    ],
    ['one whose API still runs', list([400, 1, 400, `${NODE} api.js`], [500, 400, 500, session])],
    ['one this process started', list([500, process.pid, 500, session])],
    [
      'a wrangler someone runs themselves',
      list([500, 1, 500, `${NODE} wrangler.js dev --port 8800`]),
    ],
    [
      'a command that only mentions the workspace',
      list([500, 1, 500, `tail -f ${join(SESSIONS_DIR, 's')}/wrangler.json`]),
    ],
    ['a process that does not lead its group', list([501, 1, 500, session])],
    ['process 1', list([1, 0, 1, session])],
  ])('leaves alone %s', (_, listing) => {
    expect(leftoverGroups(listing)).toEqual([])
  })
})

describe.skipIf(process.platform === 'win32')('endLeftoverGroups', () => {
  const alive = (pid: number) => {
    try {
      process.kill(pid, 0)
      return true
    } catch {
      return false
    }
  }

  it('kills a session whose API was killed, and not one whose API runs', async () => {
    // An API starts a session that ignores SIGTERM and prints its process id.
    const api = `
      const { spawn } = require('node:child_process')
      const child = spawn(process.execPath, ['-e', 'process.on("SIGTERM", () => {}); setInterval(() => {}, 1000)', '--', ...process.argv.slice(1)], { detached: true, stdio: 'ignore' })
      console.log(child.pid)
      setInterval(() => {}, 1000)`
    const start = async (name: string) => {
      const args = ['dev', '--port', '8800', ...workspaceArgs(join(SESSIONS_DIR, name))]
      const host = spawn(process.execPath, ['-e', api, '--', ...args], {
        stdio: ['ignore', 'pipe', 'ignore'],
      })
      const [printed] = (await once(host.stdout, 'data')) as [Buffer]
      return { host, child: Number(printed.toString()) }
    }
    const left = join(SESSIONS_DIR, 'leftover-test-killed')
    await mkdir(left, { recursive: true })
    await writeFile(join(left, '.dev.vars'), 'SECRET="x"')
    const killed = await start('leftover-test-killed')
    const running = await start('leftover-test-running')
    try {
      killed.host.kill('SIGKILL')
      await once(killed.host, 'exit')
      expect(alive(killed.child)).toBe(true)

      await endLeftoverGroups()
      for (let i = 0; i < 50 && alive(killed.child); i++)
        await new Promise((r) => setTimeout(r, 20))

      expect(alive(killed.child)).toBe(false)
      expect(alive(running.child)).toBe(true)
      expect(existsSync(left)).toBe(false)
    } finally {
      running.host.kill('SIGKILL')
      for (const pid of [killed.child, running.child]) if (alive(pid)) process.kill(pid, 'SIGKILL')
    }
  })
})
