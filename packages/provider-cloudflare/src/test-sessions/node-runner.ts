import { appendFile, mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'
import { spawn, type ChildProcess } from 'node:child_process'
import { TestSessionRefusal } from '@awaitstep/codegen'
import {
  endProcessGroup,
  holdWorkspace,
  removeWorkspace,
  watchProcessGroup,
} from '../process-groups.js'
import type {
  GeneratedBundle,
  ProcessGroupWatcher,
  ProcessLogEntry,
  StartedTestSessionHandle,
  TestInstanceSteps,
  TestScheduleFire,
  TestSessionHandle,
  TestSessionLogPage,
  TestSessionResponse,
  TestSessionRunner,
  TestSessionStart,
  TestSessionTarget,
} from '@awaitstep/codegen'
import {
  buildDevWorkspaceFiles,
  prepareHostWorkspace,
  writeDevWorkspace,
} from '../dev-workspace.js'
import { isStepLine, parseStepMarker, stepMarker, StepRecords, stepToken } from './step-records.js'
import {
  isScheduleLine,
  scheduleMarker,
  scheduleReportEntry,
  UNREADABLE_SCHEDULE_REPORT,
} from './schedule-records.js'
import { TEST_ACTION_HEADER, TEST_TOKEN_HEADER } from './test-entry.js'
import { hyperdriveTestDatabases } from './test-databases.js'
import { hiddenDatabases, hide, type HiddenText } from './hidden-text.js'
import { isPortListening } from '../local-dev.js'
import { SESSIONS_DIR, endLeftoverGroups, workspaceArgs } from '../leftover-groups.js'
import { logPageFromEntries, type LineTaken } from './log-page.js'
import { wranglerCommand, wranglerEnv } from '../wrangler-exec.js'
import {
  SCHEDULE_CURRENT_PATH,
  SCHEDULE_DIR,
  SCHEDULE_FIRES_PATH,
  SCHEDULE_LOOP_PATH,
  SCHEDULE_LOOP_SOURCE,
  scheduleLoopArgs,
  scheduleLoopFires,
} from './schedule-loop.js'

const LOG_FILE = 'output.log'

/**
 * A session's workspace: the runner's `containerId` for it. Exported so a
 * process that reaches a runner elsewhere names sessions the same way.
 */
export function nodeTestSessionDirectory(sessionId: string): string {
  return join(SESSIONS_DIR, sessionId)
}

/**
 * Clears up after an earlier run that ended without doing so: the workers it
 * left running, and these sessions' workspaces.
 */
export async function clearLeftNodeTestSessions(sessionIds: readonly string[]): Promise<void> {
  await endLeftoverGroups()
  await Promise.all(sessionIds.map((id) => removeWorkspace(nodeTestSessionDirectory(id))))
}

const READY_TIMEOUT_MS = 60_000
const STOPPED_WHILE_STARTING = 'Test session was stopped while starting'
const READY_POLL_MS = 500

/** Where session ports are taken from, above the single local-dev port. */
export const TEST_SESSION_PORT_RANGE = { from: 8800, to: 8899 }

/**
 * Ports handed out but not yet listening. Choosing a free port and spawning
 * are not one step, so without this two overlapping starts pick the same
 * port: the second would find the first's worker, decide it is ready, and
 * send its triggers to another workflow.
 */
const claimedPorts = new Set<number>()

/**
 * Drops every outstanding claim. The claims only describe this process's
 * in-flight starts, so they are meaningless once it restarts — a shutdown
 * hook (and a test) wants them cleared rather than leaked.
 */
export function releaseClaimedPorts(): void {
  claimedPorts.clear()
}

export interface NodeTestSessionRunnerOptions {
  readyTimeoutMs?: number
  portRange?: { from: number; to: number }
  /** Told of each session's process group as it is spawned and stopped. */
  processGroups?: ProcessGroupWatcher
}

/**
 * Runs a test session as a child process on the API host — the self-hosted
 * counterpart of the container runner.
 *
 * Each session owns a directory and a port, unlike local dev's single fixed
 * pair, because several may run at once. Output is appended to a file one
 * JSON line at a time: the request that reads the logs is never the one that
 * started them, and rewriting the whole file on every chunk both corrupts it
 * under concurrent reads and loses the cursor's meaning.
 */
export class NodeTestSessionRunner implements TestSessionRunner {
  readonly runtime = 'node' as const
  readonly testDatabases = hyperdriveTestDatabases
  // `wrangler dev` runs this one Worker; the Workers it is bound to are not there.
  readonly runsCalls = false
  private readyTimeoutMs: number
  private portRange: { from: number; to: number }
  private processGroups: ProcessGroupWatcher | undefined
  /** Each running session's steps, by session id: they live as long as its process. */
  private steps = new Map<string, StepRecords>()
  /** Each running session's token, by session id: terminate carries it. */
  private tokens = new Map<string, string>()
  /** Each running session's process group, by session id. */
  private groups = new Map<string, number>()
  /** Starts still under way, by session id: a stop has no process to end yet, so it says so here. */
  private starting = new Map<string, AbortController>()
  /** Each session's schedule loop, while one runs. */
  private scheduleLoops = new Map<string, ChildProcess>()

  constructor(options?: NodeTestSessionRunnerOptions) {
    this.readyTimeoutMs = options?.readyTimeoutMs ?? READY_TIMEOUT_MS
    this.portRange = options?.portRange ?? TEST_SESSION_PORT_RANGE
    this.processGroups = options?.processGroups
  }

  containerId(sessionId: string): string {
    return nodeTestSessionDirectory(sessionId)
  }

  async start(bundle: GeneratedBundle, target: TestSessionTarget): Promise<TestSessionStart> {
    const start = new AbortController()
    this.starting.set(target.sessionId, start)
    try {
      return await this.startUnlessStopped(bundle, target, start.signal)
    } catch (err) {
      // What a stopped start failed on is the stop's doing.
      if (start.signal.aborted) throw new TestSessionRefusal(STOPPED_WHILE_STARTING, 409)
      throw err
    } finally {
      this.starting.delete(target.sessionId)
    }
  }

  /** `stopped` is aborted once the session is stopped; what this throws then is not read. */
  private async startUnlessStopped(
    bundle: GeneratedBundle,
    target: TestSessionTarget,
    stopped: AbortSignal,
  ): Promise<TestSessionStart> {
    const dir = this.containerId(target.sessionId)
    // Until a handle exists, nothing will ever call stop() for this session:
    // a refused or failed start removes its own directory, or the user's code
    // and its installed dependencies stay on the host.
    const discard = () => removeWorkspace(dir)
    // One left by an API that was killed holds a port, and its workflow still runs.
    await endLeftoverGroups()
    await discard()
    holdWorkspace(dir)
    // Only this runner and the test entry know it: the code cannot print a
    // step line or end an instance.
    const token = stepToken()
    const marker = stepMarker(token)
    try {
      await writeDevWorkspace(
        dir,
        await buildDevWorkspaceFiles(bundle, target, {
          token,
          ...(target.testDatabases && { testDatabases: target.testDatabases }),
        }),
      )
      await prepareHostWorkspace(dir, target.dependencies, undefined, stopped)
      stopped.throwIfAborted()
    } catch (err) {
      await discard()
      throw err
    }

    const port = await this.claimPort()
    let child: ChildProcess
    try {
      stopped.throwIfAborted()
      const records = new StepRecords()
      this.steps.set(target.sessionId, records)
      this.tokens.set(target.sessionId, token)
      child = await this.spawnWrangler(
        dir,
        port,
        { steps: marker, schedules: scheduleMarker(token) },
        records,
        hiddenDatabases(target.testDatabases),
      )
      watchProcessGroup(child, this.processGroups)
      if (child.pid) this.groups.set(target.sessionId, child.pid)
      // The schedules end with the worker: a crashed one frees its port.
      child.once('exit', () => {
        this.endScheduleLoop(target.sessionId)
        if (this.groups.get(target.sessionId) === child.pid) this.groups.delete(target.sessionId)
      })
    } catch (err) {
      claimedPorts.delete(port)
      this.steps.delete(target.sessionId)
      this.tokens.delete(target.sessionId)
      await discard()
      throw err
    }

    try {
      stopped.throwIfAborted()
      await this.waitForReady(child, port, dir)
      stopped.throwIfAborted()
    } catch (err) {
      await this.tearDown({ sessionId: target.sessionId, containerId: dir })
      throw err
    } finally {
      // Only the start that claimed a port gives it back: a stop that did
      // could take the claim of the next start to be given the same one.
      claimedPorts.delete(port)
    }

    return { processId: String(child.pid), port }
  }

  async isLive(handle: StartedTestSessionHandle): Promise<boolean> {
    return this.groups.has(handle.sessionId)
  }

  /**
   * Refuses a session whose worker is gone (crashed, stopping, or from before
   * a restart). Its record can still say it runs, and its port may by now be
   * another session's: the payload would run that person's workflow.
   */
  private requireLive(handle: StartedTestSessionHandle): void {
    if (!this.groups.has(handle.sessionId)) {
      throw new TestSessionRefusal('Test session has stopped', 410)
    }
  }

  async trigger(handle: StartedTestSessionHandle, payload: unknown): Promise<TestSessionResponse> {
    this.requireLive(handle)
    return request(`http://localhost:${handle.port}/`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload ?? {}),
    })
  }

  async instanceStatus(
    handle: StartedTestSessionHandle,
    instanceId: string,
  ): Promise<TestSessionResponse> {
    this.requireLive(handle)
    return request(
      `http://localhost:${handle.port}/?instanceId=${encodeURIComponent(instanceId)}`,
      {
        method: 'GET',
      },
    )
  }

  /** The worker's own send-event request, which it has when the workflow has a wait. */
  async sendEvent(
    handle: StartedTestSessionHandle,
    instanceId: string,
    type: string,
    payload: unknown,
  ): Promise<TestSessionResponse> {
    this.requireLive(handle)
    return request(`http://localhost:${handle.port}/`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'send-event', instanceId, type, payload }),
    })
  }

  /** What the session's step lines said of one instance; nothing yet for one not heard of. */
  async instanceSteps(
    handle: StartedTestSessionHandle,
    instanceId: string,
  ): Promise<TestInstanceSteps | null> {
    return this.steps.get(handle.sessionId)?.read(instanceId) ?? { steps: [] }
  }

  /** Ends one instance through the session's own entry; the session stays up. */
  async terminate(
    handle: StartedTestSessionHandle,
    instanceId: string,
  ): Promise<TestSessionResponse> {
    this.requireLive(handle)
    return request(
      `http://localhost:${handle.port}/?instanceId=${encodeURIComponent(instanceId)}`,
      {
        method: 'POST',
        headers: {
          [TEST_ACTION_HEADER]: 'terminate',
          [TEST_TOKEN_HEADER]: this.tokens.get(handle.sessionId) ?? '',
        },
      },
    )
  }

  async logs(handle: StartedTestSessionHandle, after?: string): Promise<TestSessionLogPage> {
    const entries = await readLogEntries(handle.containerId)
    return logPageFromEntries(entries, entries.length, after)
  }

  /**
   * Runs the schedule loop beside the session's worker, its output in the
   * session's. The loop ends with this process (its stdin closes) and with
   * the worker, so it never fires at a port another session holds by then.
   */
  async startSchedules(
    handle: StartedTestSessionHandle,
    fires: readonly TestScheduleFire[],
  ): Promise<void> {
    this.requireLive(handle)
    const dir = handle.containerId
    const generation = randomUUID()
    try {
      // Never recreates a workspace a stop already removed.
      await mkdir(join(dir, SCHEDULE_DIR)).catch((err: NodeJS.ErrnoException) => {
        if (err.code !== 'EEXIST') throw err
      })
      await writeFile(join(dir, SCHEDULE_LOOP_PATH), SCHEDULE_LOOP_SOURCE, 'utf-8')
      await writeFile(join(dir, SCHEDULE_FIRES_PATH), JSON.stringify(scheduleLoopFires(fires)))
      await writeFile(join(dir, SCHEDULE_CURRENT_PATH), generation)
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === 'ENOENT') {
        throw new TestSessionRefusal('Test session has stopped', 410)
      }
      // Host paths stay out of what the client is told.
      throw new Error('Could not start the schedules', { cause: err })
    }
    // Our own node, with nothing from the host's environment: the loop needs none.
    const child = spawn(
      process.execPath,
      [
        SCHEDULE_LOOP_PATH,
        ...scheduleLoopArgs({ host: 'localhost', port: handle.port, generation, withParent: true }),
      ],
      { cwd: dir, stdio: ['pipe', 'pipe', 'pipe'], env: {} },
    )
    await new Promise<void>((resolve, reject) => {
      child.once('spawn', () => resolve())
      child.once('error', () => reject(new Error('Could not start the schedules')))
    })
    const logPath = join(dir, LOG_FILE)
    child.stdout?.setEncoding('utf8')
    child.stderr?.setEncoding('utf8')
    child.stdout?.on(
      'data',
      lineWriter(logPath, 'stdout', () => false),
    )
    child.stderr?.on(
      'data',
      lineWriter(logPath, 'stderr', () => false),
    )
    child.once('exit', () => {
      if (this.scheduleLoops.get(handle.sessionId) === child) {
        this.scheduleLoops.delete(handle.sessionId)
      }
    })
    // A Start that raced this one may have registered its loop meanwhile.
    this.endScheduleLoop(handle.sessionId)
    this.scheduleLoops.set(handle.sessionId, child)
  }

  async stopSchedules(handle: StartedTestSessionHandle): Promise<void> {
    await writeFile(join(handle.containerId, SCHEDULE_CURRENT_PATH), '').catch(() => {})
    this.endScheduleLoop(handle.sessionId)
  }

  private endScheduleLoop(sessionId: string) {
    const loop = this.scheduleLoops.get(sessionId)
    if (!loop) return
    this.scheduleLoops.delete(sessionId)
    loop.kill('SIGTERM')
  }

  /**
   * Stops the session's process group and removes its workspace.
   *
   * Deliberately not by port: ports are reused, so a late stop for one
   * session would kill whichever session now holds it — and the port-killer's
   * macOS path (`lsof -ti :port | xargs kill -9`) also matches the API's own
   * client connections to that port, which can take down the API itself. The
   * group covers npx and workerd, including a start that never bound a port.
   *
   * Only a group this runner started, never the handle's own process id: that
   * may name a process that ended, and its number someone else's since.
   */
  async stop(handle: TestSessionHandle): Promise<void> {
    const start = this.starting.get(handle.sessionId)
    start?.abort()
    await this.tearDown(handle)
  }

  /** What a stop does, without saying one was asked for: a start that failed clears up with it. */
  private async tearDown(handle: TestSessionHandle): Promise<void> {
    this.endScheduleLoop(handle.sessionId)
    const group = this.groups.get(handle.sessionId)
    // Before it is gone: nothing more is sent to its port from here on.
    this.groups.delete(handle.sessionId)
    if (group !== undefined) await endProcessGroup(group)
    this.steps.delete(handle.sessionId)
    this.tokens.delete(handle.sessionId)
    await removeWorkspace(handle.containerId)
  }

  /** The first port that is neither listening nor already handed out. */
  private async claimPort(): Promise<number> {
    for (let port = this.portRange.from; port <= this.portRange.to; port++) {
      if (claimedPorts.has(port)) continue
      if (await isPortListening(port)) continue
      claimedPorts.add(port)
      return port
    }
    throw new Error('No free port for a test session')
  }

  private async spawnWrangler(
    dir: string,
    port: number,
    markers: { steps: string; schedules: string },
    records: StepRecords,
    hidden: readonly HiddenText[],
  ): Promise<ChildProcess> {
    // Our own wrangler, by absolute path, with a withheld environment: the
    // workspace's node_modules is user-controlled, and `npx` would prefer
    // whatever `wrangler` it finds there. See wrangler-exec.ts.
    //
    // Detached so the child leads its own process group — node is a wrapper
    // here too, and signalling it alone leaves workerd running.
    const wrangler = wranglerCommand()
    const child = spawn(
      wrangler.command,
      [...wrangler.args, 'dev', '--port', String(port), ...workspaceArgs(dir)],
      {
        cwd: dir,
        stdio: ['ignore', 'pipe', 'pipe'],
        detached: true,
        // Its own log file would outlive the session, with everything the session printed.
        env: wranglerEnv({ WRANGLER_WRITE_LOGS: 'false' }),
      },
    )

    // Without this listener a spawn failure (ENOENT, EMFILE) is an unhandled
    // 'error' event, which takes the whole API process down.
    const spawned = new Promise<ChildProcess>((resolve, reject) => {
      child.once('spawn', () => resolve(child))
      child.once('error', (err) => reject(new Error(`Could not start wrangler: ${err.message}`)))
    })

    const logPath = join(dir, LOG_FILE)
    const steps = sessionLines(markers, records)
    // Decoded as a stream, so a character split across chunks stays whole.
    child.stdout?.setEncoding('utf8')
    child.stderr?.setEncoding('utf8')
    child.stdout?.on('data', lineWriter(logPath, 'stdout', steps, hidden))
    child.stderr?.on('data', lineWriter(logPath, 'stderr', steps, hidden))

    return spawned
  }

  /**
   * Waits for the port to accept connections, giving up early if the child
   * exits first — otherwise a wrangler that dies on a config error costs the
   * full timeout and reports nothing about why.
   */
  private async waitForReady(child: ChildProcess, port: number, dir: string): Promise<void> {
    const deadline = Date.now() + this.readyTimeoutMs
    let exited: number | null = null
    child.once('exit', (code) => {
      exited = code ?? 0
    })

    while (Date.now() < deadline) {
      const listening = await isPortListening(port)
      // Asked first, and after the port: with this worker gone, whatever is
      // listening there is not it.
      if (exited !== null) {
        const tail = (await readLogEntries(dir))
          .slice(-10)
          .map((entry) => entry.text)
          .join('\n')
        throw new Error(`wrangler dev exited with code ${exited}: ${tail}`.slice(0, 600))
      }
      if (listening) return
      await new Promise((resolve) => setTimeout(resolve, READY_POLL_MS))
    }
    throw new Error(
      `wrangler dev did not become ready within ${Math.round(this.readyTimeoutMs / 1000)}s`,
    )
  }
}

/**
 * Appends complete lines to the session log. A chunk can end mid-line, so
 * the remainder is held until the rest of it arrives rather than written as
 * an entry the reader would see twice, half each time.
 */
/** The most of an unfinished line held back; a step line is far shorter. */
const MAX_PENDING = 64 * 1024

/**
 * What becomes of each line the session's worker prints. Step lines go to the
 * session's step records, never to its Output; a schedule's report becomes
 * the block Output shows for that run. It runs in the child's 'data'
 * listener, where a throw would take the API down, so it never throws.
 */
export function sessionLines(
  markers: { steps: string; schedules: string },
  records: Pick<StepRecords, 'write'>,
): (line: string) => LineTaken {
  return (line) => {
    if (isScheduleLine(line, markers.schedules)) {
      return scheduleReportEntry(line, markers.schedules) ?? UNREADABLE_SCHEDULE_REPORT
    }
    if (!isStepLine(line, markers.steps)) return false
    try {
      const event = parseStepMarker(line, markers.steps)
      if (event) records.write(event)
    } catch {
      // A step line that cannot be recorded is dropped, never shown.
    }
    return true
  }
}

export function lineWriter(
  logPath: string,
  stream: ProcessLogEntry['stream'],
  taken: (line: string) => LineTaken,
  hidden: readonly HiddenText[] = [],
) {
  let pending = ''
  // Each append waits for the one before it: appends run side by side could land out of order.
  let appended: Promise<void> = Promise.resolve()
  return (data: string | Buffer) => {
    pending += typeof data === 'string' ? data : data.toString()
    const lines = pending.split('\n')
    pending = lines.pop() ?? ''
    // Output with no newline would otherwise grow in the API's memory: shown as a line of its own.
    if (pending.length > MAX_PENDING) {
      lines.push(pending)
      pending = ''
    }
    const written = lines.flatMap((text) => {
      if (text.length === 0) return []
      const given = taken(text)
      if (given === true) return []
      const entry = given === false ? { stream, text: hide(text, hidden) } : given
      return [JSON.stringify({ timestamp: Date.now(), ...entry })]
    })
    if (written.length === 0) return
    const chunk = `${written.join('\n')}\n`
    appended = appended.then(() => appendFile(logPath, chunk, 'utf-8')).catch(() => {})
  }
}

async function readLogEntries(dir: string): Promise<ProcessLogEntry[]> {
  try {
    const content = await readFile(join(dir, LOG_FILE), 'utf-8')
    return content
      .split('\n')
      .filter((line) => line.length > 0)
      .flatMap((line) => {
        try {
          return [JSON.parse(line) as ProcessLogEntry]
        } catch {
          // A line still being appended; it will parse on the next read.
          return []
        }
      })
  } catch {
    return []
  }
}

async function request(url: string, init: RequestInit): Promise<TestSessionResponse> {
  const response = await fetch(url, init)
  const text = await response.text()
  let body: unknown = text || null
  try {
    body = text ? JSON.parse(text) : null
  } catch {
    // Not JSON — the text is the body.
  }
  return { status: response.status, body }
}
