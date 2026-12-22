import { writeFile, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { exec, spawn, type ChildProcess } from 'node:child_process'
import { promisify } from 'node:util'
import { createConnection } from 'node:net'
import type { GeneratedBundle, LocalDevOptions, ProcessLogEntry } from '@awaitstep/codegen'
import { buildDevWorkspaceFiles, prepareHostWorkspace, writeDevWorkspace } from './dev-workspace.js'
import { LOCAL_DEV_DIR, endLeftoverGroups, workspaceArgs } from './leftover-groups.js'
import { wranglerCommand, wranglerEnv } from './wrangler-exec.js'
import {
  endProcessGroup,
  holdWorkspace,
  removeWorkspace,
  watchProcessGroup,
} from './process-groups.js'

const execAsync = promisify(exec)

export const LOCAL_DEV_PORT = 8787
let activeChild: ChildProcess | null = null
/** Settles once every process told to stop is gone: they all use one port. */
let ending: Promise<unknown> = Promise.resolve()
/** Aborts the start under way, if there is one. */
let starting: AbortController | null = null
/** Starts and removals run one after another: they share one directory. */
let queue: Promise<unknown> = Promise.resolve()

function enqueue<T>(work: () => Promise<T>): Promise<T> {
  const result = queue.then(work)
  queue = result.catch(() => {})
  return result
}
const LOG_FILE = join(LOCAL_DEV_DIR, 'output.log')
const MAX_LOG_LINES = 500

/** Kill whatever process is listening on the given port. */
export async function killPort(port: number = LOCAL_DEV_PORT): Promise<void> {
  // Try fuser (Debian/slim), then lsof (macOS), then ss+kill (fallback)
  const commands = [
    `fuser -k ${port}/tcp`,
    `lsof -ti :${port} | xargs kill -9`,
    `ss -tlnp sport = :${port} | grep -oP 'pid=\\K[0-9]+' | xargs -r kill -9`,
  ]

  for (const cmd of commands) {
    try {
      await execAsync(cmd)
      await new Promise((r) => setTimeout(r, 500))
      return
    } catch {
      // Command not available or no process — try next
    }
  }
}

/** Check if a port is currently listening. */
export function isPortListening(port: number = LOCAL_DEV_PORT): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = createConnection({ port, host: 'localhost' })
    socket.once('connect', () => {
      socket.destroy()
      resolve(true)
    })
    socket.once('error', () => {
      resolve(false)
    })
  })
}

/** Read logs from the local dev log file. */
export async function readLogs(since?: number): Promise<ProcessLogEntry[]> {
  try {
    const content = await readFile(LOG_FILE, 'utf-8')
    const logs: ProcessLogEntry[] = JSON.parse(content)
    if (!since) return logs.slice(-MAX_LOG_LINES)
    return logs.filter((l) => l.timestamp > since)
  } catch {
    return []
  }
}

export async function startLocalDev(
  bundle: GeneratedBundle,
  options: LocalDevOptions,
): Promise<{ port: number; url: string; pid: number }> {
  halt()
  const start = new AbortController()
  starting = start
  return enqueue(async () => {
    try {
      return await startUnlessStopped(bundle, options, start.signal)
    } catch (err) {
      await removeWorkspace(LOCAL_DEV_DIR)
      if (start.signal.aborted) {
        throw new Error('Local dev was stopped while starting', { cause: err })
      }
      throw err
    } finally {
      if (starting === start) starting = null
    }
  })
}

/** `stopped` is aborted by a stop, or by the next start; what this throws then is not read. */
async function startUnlessStopped(
  bundle: GeneratedBundle,
  options: LocalDevOptions,
  stopped: AbortSignal,
): Promise<{ port: number; url: string; pid: number }> {
  await ending
  await endLeftoverGroups()
  stopped.throwIfAborted()

  // Wipe and recreate fixed deploy dir
  await removeWorkspace(LOCAL_DEV_DIR)
  holdWorkspace(LOCAL_DEV_DIR)
  await writeDevWorkspace(LOCAL_DEV_DIR, await buildDevWorkspaceFiles(bundle, options))
  await prepareHostWorkspace(LOCAL_DEV_DIR, options.dependencies, undefined, stopped)
  stopped.throwIfAborted()

  // Our own wrangler by absolute path, with a withheld environment — the
  // workspace's node_modules is user-controlled and `npx` would search it
  // first. See wrangler-exec.ts.
  //
  // Detached so the child leads its own process group: signalling the node
  // wrapper alone leaves workerd running. The group is what gets killed if
  // the start never finishes.
  const wrangler = wranglerCommand()
  const child = spawn(
    wrangler.command,
    [
      ...wrangler.args,
      'dev',
      '--port',
      String(LOCAL_DEV_PORT),
      '--ip',
      '127.0.0.1',
      ...workspaceArgs(LOCAL_DEV_DIR),
    ],
    {
      cwd: LOCAL_DEV_DIR,
      stdio: ['ignore', 'pipe', 'pipe'],
      detached: true,
      env: wranglerEnv(),
    },
  )

  activeChild = child
  watchProcessGroup(child, options.processGroups)
  child.on('exit', () => {
    if (activeChild === child) activeChild = null
  })

  const logs: ProcessLogEntry[] = []
  let externalUrl = ''

  function appendLog(stream: 'stdout' | 'stderr', data: Buffer) {
    const lines = data
      .toString()
      .split('\n')
      .filter((l) => l.length > 0)
    const now = Date.now()
    for (const text of lines) {
      logs.push({ timestamp: now, stream, text })
      if (logs.length > MAX_LOG_LINES) logs.splice(0, logs.length - MAX_LOG_LINES)
      // Capture the last non-loopback URL from wrangler output
      const urlMatch = text.match(/https?:\/\/([\d.]+):(\d+)/)
      if (urlMatch) {
        const ip = urlMatch[1]
        if (ip !== '0.0.0.0' && ip !== '127.0.0.1') {
          externalUrl = `http://${ip}:${urlMatch[2]}`
        }
      }
    }
    // Persist to file so logs survive without session state
    writeFile(LOG_FILE, JSON.stringify(logs), 'utf-8').catch(() => {})
  }

  child.stdout?.on('data', (data: Buffer) => appendLog('stdout', data))
  child.stderr?.on('data', (data: Buffer) => appendLog('stderr', data))

  const fallbackUrl = `http://localhost:${LOCAL_DEV_PORT}`
  try {
    await waitForReady(child, fallbackUrl, logs)
  } catch (err) {
    // The caller only gets a rejection, so nothing else would ever stop this
    // child. Freeing the port is not enough on its own: a start that times
    // out while npx is still downloading has nothing listening yet, and
    // wrangler would bind the port afterwards and keep running.
    // The group includes npx and anything it spawned, so this also stops a
    // wrangler that had not bound the port yet.
    if (activeChild === child) endActiveChild()
    await ending
    throw err
  }
  // Wait briefly for wrangler to print the additional IP lines after "Ready on"
  await new Promise((r) => setTimeout(r, 1000))
  stopped.throwIfAborted()

  return { port: LOCAL_DEV_PORT, url: externalUrl || fallbackUrl, pid: child.pid! }
}

/** Stop the process this host started; never kills whatever else owns the port. */
export async function stopLocalDev(): Promise<void> {
  halt()
  await enqueue(async () => {
    await ending
    await removeWorkspace(LOCAL_DEV_DIR)
  })
}

function halt(): void {
  starting?.abort()
  endActiveChild()
}

/** One that already exited is not active any more: its number may be another's. */
function endActiveChild(): void {
  const pid = activeChild?.pid
  activeChild = null
  if (pid) ending = Promise.all([ending, endProcessGroup(pid)])
}

function waitForReady(child: ChildProcess, url: string, logs: ProcessLogEntry[]): Promise<void> {
  return new Promise((resolve, reject) => {
    const timeout = setTimeout(() => {
      reject(new Error('wrangler dev did not start within 30 seconds'))
    }, 30_000)

    child.stdout?.on('data', (data: Buffer) => {
      const text = data.toString()
      if (text.includes('Ready on') || text.includes(url)) {
        clearTimeout(timeout)
        resolve()
      }
    })

    child.on('error', (err) => {
      clearTimeout(timeout)
      reject(err)
    })

    child.on('close', (code) => {
      clearTimeout(timeout)
      const recentStderr = logs
        .filter((l) => l.stream === 'stderr')
        .slice(-10)
        .map((l) => l.text)
        .join('\n')
      reject(new Error(`wrangler dev exited with code ${code}: ${recentStderr.slice(0, 500)}`))
    })
  })
}
