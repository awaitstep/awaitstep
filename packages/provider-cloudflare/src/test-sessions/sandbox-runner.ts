import type {
  GeneratedBundle,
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
import { TestSessionRefusal } from '@awaitstep/codegen'
import { assertRegistryDependencies } from '@awaitstep/ir'
import { buildDevWorkspaceFiles } from '../dev-workspace.js'
import { completeLines, logPageFromBuffers } from './log-page.js'
import { isStepLine, stepMarker, stepsFromLines, stepToken } from './step-records.js'
import {
  isScheduleLine,
  scheduleMarker,
  scheduleReportEntry,
  UNREADABLE_SCHEDULE_REPORT,
} from './schedule-records.js'
import { TEST_ACTION_HEADER, TEST_TOKEN_HEADER } from './test-entry.js'
import { hyperdriveTestDatabases } from './test-databases.js'
import {
  hiddenDatabases,
  hide,
  OUTPUT_FILTER_PATH,
  outputFilterSource,
  type HiddenText,
} from './hidden-text.js'
import {
  SCHEDULE_CURRENT_PATH,
  SCHEDULE_DIR,
  SCHEDULE_FIRES_PATH,
  SCHEDULE_LOOP_PATH,
  SCHEDULE_LOOP_SOURCE,
  scheduleLoopArgs,
  scheduleLoopFires,
} from './schedule-loop.js'

import {
  NO_SANDBOX_CONTAINER,
  isSandboxNotRunning,
  isSandboxNotStarted,
  type SandboxFetchInit,
  type SandboxHandle,
  type SandboxInstance,
  type SandboxProcessLogs,
} from '../sandbox/handle.js'

// The sandbox is handed in by the Worker entry as a factory, the same seam the
// deployer uses: this module names no runtime.
type Sandbox = SandboxHandle

const WORKSPACE = '/workspace'
const WRANGLER_PORT = 8787
const PROCESS_ID = 'wrangler-dev'
/** The schedule loop's process ids start with this; each start gets its own. */
const SCHEDULES_PROCESS = 'schedules-'

/**
 * A session's step marker. The runner keeps no state, so the session's token
 * is its process id, which only the runner and the session's record hold.
 */
function markerOf(processId: string): string {
  return stepMarker(processId)
}
const INSTALL_TIMEOUT_MS = 120_000
const SESSION_STOPPED = 'Test session has stopped'

/**
 * A log past what one read returns ends in a line that says so. The read is
 * the log's start each time, so the line keeps its place and is sent once.
 */
function withCutNotice(output: SandboxProcessLogs): SandboxProcessLogs {
  if (!output.truncated) return output
  return {
    ...output,
    stderr: `${output.stderr}\nOutput is too long: the rest is not shown. Stop and start the session to see new output.\n`,
  }
}
const START_TOO_SLOW = 'Test session took too long to start'
const READY_TIMEOUT_MS = 90_000
const DEFAULT_INACTIVITY_TIMEOUT_MS = 5 * 60_000

export interface SandboxTestSessionRunnerOptions {
  /** How long to wait for `wrangler dev` to answer. Default: 90s. */
  readyTimeoutMs?: number
  /**
   * How long the container keeps running once nothing calls it: the platform
   * stops it after that. Never shorter than the session's own idle timeout, or
   * wrangler disappears while the API still believes the session is live.
   * Default: 5 minutes.
   */
  inactivityTimeoutMs?: number
  /** The container's size, where each start picks one. A configuration that holds one size for all ignores it. */
  instance?: SandboxInstance
  /**
   * How long a start may take in all. The install and the wait for the worker
   * are each cut to what is left of it, so a start its caller has given up on
   * does not go on running. Default: each step's own limit.
   */
  startTimeoutMs?: number
}

/**
 * Runs a test session in a Cloudflare container: write the bundle, install
 * dependencies, start `wrangler dev` as a background process, then proxy
 * triggers into it.
 *
 * Requests reach the worker through `containerFetch`, not through a preview
 * URL: a public address for the session would be one outside our
 * authorization. Proxying keeps the session private and needs nothing new.
 *
 * The container starts in `start` and nowhere else. Every later call on a
 * session whose container is gone is refused with 410 and starts nothing, so
 * a read that arrives after a stop cannot leave a container running.
 */
export class SandboxTestSessionRunner implements TestSessionRunner {
  readonly runtime = 'sandbox' as const
  readonly testDatabases = hyperdriveTestDatabases
  // `wrangler dev` runs this one Worker; the Workers it is bound to are not there.
  readonly runsCalls = false
  private getSandbox: (id: string) => Sandbox
  private readyTimeoutMs: number
  private inactivityTimeoutMs: number
  private instance: SandboxInstance | undefined
  private startTimeoutMs: number | undefined

  constructor(getSandbox: (id: string) => Sandbox, options?: SandboxTestSessionRunnerOptions) {
    this.getSandbox = getSandbox
    this.readyTimeoutMs = options?.readyTimeoutMs ?? READY_TIMEOUT_MS
    this.inactivityTimeoutMs = options?.inactivityTimeoutMs ?? DEFAULT_INACTIVITY_TIMEOUT_MS
    this.instance = options?.instance
    this.startTimeoutMs = options?.startTimeoutMs
  }

  private sandboxFor(containerId: string): Sandbox {
    return this.getSandbox(containerId)
  }

  containerId(sessionId: string): string {
    // One case, so a session id differing only in case names the same
    // container everywhere; deriving it here means the API can record the
    // container before the container exists.
    return `test-${sessionId}`.toLowerCase()
  }

  async start(bundle: GeneratedBundle, target: TestSessionTarget): Promise<TestSessionStart> {
    const containerId = this.containerId(target.sessionId)
    const sandbox = this.sandboxFor(containerId)

    // The session's token: in the process id, never in an API response.
    const processId = `${PROCESS_ID}-${stepToken()}`
    const deadline = this.startTimeoutMs && Date.now() + this.startTimeoutMs
    /** A step's own limit, cut to what is left of the start's. */
    const within = (limitMs: number) => {
      if (!deadline) return limitMs
      const left = deadline - Date.now()
      if (left <= 0) throw new TestSessionRefusal(START_TOO_SLOW, 504)
      return Math.min(limitMs, left)
    }
    try {
      // The one place a session's container starts, with the time it may go unused.
      await sandbox
        .start({
          inactivityTimeoutMs: this.inactivityTimeoutMs,
          ...(this.instance !== undefined && { instance: this.instance }),
        })
        .catch((err: unknown) => {
          // No container came up: capacity, as a session past the install's
          // own count is, and nothing of this session's to report. Read here
          // only: what the worker prints later is its own to say.
          if (!isSandboxNotStarted(err)) throw err
          throw new TestSessionRefusal(NO_SANDBOX_CONTAINER, 429, {
            retryAfterSeconds: 30,
            cause: err,
          })
        })
      const files = await buildDevWorkspaceFiles(bundle, target, {
        token: processId,
        ...(target.testDatabases && { testDatabases: target.testDatabases }),
      })
      const nestedDirs = [
        ...new Set(
          files
            .map((file) => file.path)
            .filter((path) => path.includes('/'))
            .map((path) => path.slice(0, path.lastIndexOf('/'))),
        ),
      ]
      if (nestedDirs.length > 0) {
        // A write does not create parent directories.
        await sandbox.exec(`mkdir -p ${nestedDirs.join(' ')}`, { cwd: WORKSPACE })
      }
      for (const file of files) {
        await sandbox.writeFile(`${WORKSPACE}/${file.path}`, file.content)
      }

      if (target.dependencies && Object.keys(target.dependencies).length > 0) {
        assertRegistryDependencies(target.dependencies)
        const install = await sandbox.exec(
          'npm install --omit=dev --ignore-scripts --no-audit --no-fund',
          { cwd: WORKSPACE, timeout: within(INSTALL_TIMEOUT_MS) },
        )
        if (!install.success) {
          throw new Error(`Dependency install failed: ${String(install.stderr).slice(0, 500)}`)
        }
      }

      // Before the worker starts: one started past the limit has no session.
      const readyWithin = within(this.readyTimeoutMs)
      // Its record and its logs stay after an exit: a crash on startup is the
      // one case where the output matters most.
      const hidden = hiddenDatabases(target.testDatabases)
      const worker = `npx wrangler dev --port ${WRANGLER_PORT} --ip 0.0.0.0`
      if (hidden.length > 0) {
        await sandbox.writeFile(
          `${WORKSPACE}/${OUTPUT_FILTER_PATH}`,
          outputFilterSource(hidden, [markerOf(processId), scheduleMarker(processId)]),
        )
      }
      await sandbox.startProcess(
        hidden.length > 0 ? `node ${OUTPUT_FILTER_PATH} ${worker}` : worker,
        {
          cwd: WORKSPACE,
          processId,
        },
      )

      const handle: StartedTestSessionHandle = {
        sessionId: target.sessionId,
        containerId,
        // The id asked for, which the marker and terminate are made from.
        processId,
        port: WRANGLER_PORT,
      }
      await this.waitForReady(sandbox, handle, readyWithin, hidden)
      return { processId: handle.processId, port: handle.port }
    } catch (err) {
      // Nothing else knows this container exists yet, and it bills from the
      // moment it starts — the reaper would only find it minutes later.
      await sandbox.destroy().catch(() => {})
      // A step cut short by the start's own limit failed for that, whatever it said.
      if (deadline && Date.now() >= deadline && !(err instanceof TestSessionRefusal)) {
        throw new TestSessionRefusal(START_TOO_SLOW, 504)
      }
      throw err
    }
  }

  async trigger(handle: StartedTestSessionHandle, payload: unknown): Promise<TestSessionResponse> {
    return this.proxy(handle, `http://localhost:${handle.port}/`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload ?? {}),
    })
  }

  async instanceStatus(
    handle: StartedTestSessionHandle,
    instanceId: string,
  ): Promise<TestSessionResponse> {
    const url = `http://localhost:${handle.port}/?instanceId=${encodeURIComponent(instanceId)}`
    return this.proxy(handle, url, { method: 'GET' })
  }

  /** The worker's own send-event request, which it has when the workflow has a wait. */
  async sendEvent(
    handle: StartedTestSessionHandle,
    instanceId: string,
    type: string,
    payload: unknown,
  ): Promise<TestSessionResponse> {
    return this.proxy(handle, `http://localhost:${handle.port}/`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'send-event', instanceId, type, payload }),
    })
  }

  /**
   * One instance's steps, from the step lines in the process's output. The
   * container keeps the output, so nothing here does: it is read again each
   * time, while the pane watches one instance.
   */
  async instanceSteps(
    handle: StartedTestSessionHandle,
    instanceId: string,
  ): Promise<TestInstanceSteps | null> {
    const output = await this.session(() =>
      this.sandboxFor(handle.containerId).getProcessLogs(handle.processId),
    )
    const marker = markerOf(handle.processId)
    return stepsFromLines(
      [...completeLines(output.stdout), ...completeLines(output.stderr)],
      marker,
      instanceId,
    )
  }

  /** Ends one instance through the session's own entry; the session stays up. */
  async terminate(
    handle: StartedTestSessionHandle,
    instanceId: string,
  ): Promise<TestSessionResponse> {
    const url = `http://localhost:${handle.port}/?instanceId=${encodeURIComponent(instanceId)}`
    return this.proxy(handle, url, {
      method: 'POST',
      headers: { [TEST_ACTION_HEADER]: 'terminate', [TEST_TOKEN_HEADER]: handle.processId },
    })
  }

  async logs(handle: StartedTestSessionHandle, after?: string): Promise<TestSessionLogPage> {
    const output = await this.session(() =>
      this.sandboxFor(handle.containerId).getProcessLogs(handle.processId),
    )
    const marker = markerOf(handle.processId)
    const schedules = scheduleMarker(handle.processId)
    // Step lines are the Instance pane's, not Output's; a schedule's report is shown as its run's block.
    return logPageFromBuffers(withCutNotice(output), after, Date.now(), {
      skip: (line) => isStepLine(line, marker),
      // Read only for the lines this page sends: the whole buffer is paged on every tick.
      shape: (line) =>
        isScheduleLine(line, schedules)
          ? (scheduleReportEntry(line, schedules) ?? UNREADABLE_SCHEDULE_REPORT)
          : undefined,
    })
  }

  /**
   * Runs the schedule loop beside the worker; the container ends it with the
   * session. Its output stays in the container, not in the session's.
   */
  async startSchedules(
    handle: StartedTestSessionHandle,
    fires: readonly TestScheduleFire[],
  ): Promise<void> {
    const sandbox = this.sandboxFor(handle.containerId)
    await this.assertWorker(sandbox, handle)
    const generation = crypto.randomUUID()
    try {
      await sandbox.exec(`mkdir -p ${SCHEDULE_DIR}`, { cwd: WORKSPACE })
      await sandbox.writeFile(`${WORKSPACE}/${SCHEDULE_LOOP_PATH}`, SCHEDULE_LOOP_SOURCE)
      await sandbox.writeFile(
        `${WORKSPACE}/${SCHEDULE_FIRES_PATH}`,
        JSON.stringify(scheduleLoopFires(fires)),
      )
      // Written before the earlier loops are ended: whichever outlives this
      // finds another Start's id and stops before it fires again.
      await sandbox.writeFile(`${WORKSPACE}/${SCHEDULE_CURRENT_PATH}`, generation)
      await this.endScheduleLoops(sandbox)
      // wrangler listens on 0.0.0.0: IPv4, whatever `localhost` resolves to.
      const args = scheduleLoopArgs({ host: '127.0.0.1', port: handle.port, generation })
      await sandbox.startProcess(`node ${SCHEDULE_LOOP_PATH} ${args.map(shellWord).join(' ')}`, {
        cwd: WORKSPACE,
        processId: `${SCHEDULES_PROCESS}${generation}`,
      })
    } catch (err) {
      // The platform's own wording stays out of what the client is told.
      throw new Error('Could not start the schedules', { cause: err })
    }
  }

  async stopSchedules(handle: StartedTestSessionHandle): Promise<void> {
    const sandbox = this.sandboxFor(handle.containerId)
    await this.assertWorker(sandbox, handle)
    try {
      await sandbox.writeFile(`${WORKSPACE}/${SCHEDULE_CURRENT_PATH}`, '')
      await this.endScheduleLoops(sandbox)
    } catch (err) {
      throw new Error('Could not stop the schedules', { cause: err })
    }
  }

  /**
   * Only what is known counts against a session: a container that is gone, or
   * a worker that has ended. A check that could not be made (the platform
   * failing for a moment) leaves the session as its record has it; were it
   * gone after all, its next use says so.
   */
  async isLive(handle: StartedTestSessionHandle): Promise<boolean> {
    try {
      const worker = await this.sandboxFor(handle.containerId).getProcess(handle.processId)
      return worker?.status === 'running'
    } catch (err) {
      return !isSandboxNotRunning(err)
    }
  }

  /**
   * The session's worker is still in its container. Without it the container
   * is gone (stopped, idled out) or the worker died: the session is over, and
   * nothing is set up in a container that runs no worker.
   */
  private async assertWorker(sandbox: Sandbox, handle: StartedTestSessionHandle) {
    if (!(await this.isLive(handle))) throw new TestSessionRefusal(SESSION_STOPPED, 410)
  }

  /**
   * A call into a started session's container. One whose container no longer
   * runs is refused as stopped, which is what ends a stream still reading it.
   */
  private async session<T>(work: () => Promise<T>): Promise<T> {
    try {
      return await work()
    } catch (err) {
      if (isSandboxNotRunning(err)) throw new TestSessionRefusal(SESSION_STOPPED, 410)
      throw err
    }
  }

  private async endScheduleLoops(sandbox: Sandbox) {
    for (const process of await sandbox.listProcesses()) {
      if (process.status !== 'exited' && process.id.startsWith(SCHEDULES_PROCESS)) {
        await sandbox.killProcess(process.id).catch(() => {})
      }
    }
  }

  async stop(handle: TestSessionHandle): Promise<void> {
    // Disposing the container stops everything in it, which is why this is
    // safe for a session that never finished starting — the reaper calls it
    // with nothing but the container id.
    await this.sandboxFor(handle.containerId)
      .destroy()
      .catch(() => {})
  }

  private async proxy(
    handle: StartedTestSessionHandle,
    url: string,
    init: SandboxFetchInit,
  ): Promise<TestSessionResponse> {
    return this.session(async () => {
      const sandbox = this.sandboxFor(handle.containerId)
      const response = await sandbox.containerFetch(url, init, handle.port)
      const text = await response.text()
      return { status: response.status, body: parseBody(text) }
    })
  }

  /**
   * Waits until the port is actually accepting connections, or the worker's
   * process has ended: a crash at startup is reported at once, with its output.
   */
  private async waitForReady(
    sandbox: Sandbox,
    handle: StartedTestSessionHandle,
    timeoutMs: number,
    hidden: readonly HiddenText[],
  ): Promise<void> {
    try {
      await sandbox.waitForPort(handle.port, {
        timeout: timeoutMs,
        processId: handle.processId,
      })
    } catch (err) {
      const logs = await this.logs(handle).catch(() => ({ entries: [], cursor: '' }))
      const tail = logs.entries
        .slice(-10)
        .map((entry) => entry.text)
        .join('\n')
      // The process id is the session's token: kept out of the error the client sees.
      const reason = hide(tail || (err instanceof Error ? err.message : String(err)), hidden)
        .split(handle.processId)
        .join('[process]')
      throw new Error(
        `wrangler dev did not become ready within ${Math.round(timeoutMs / 1000)}s: ${reason}`.slice(
          0,
          600,
        ),
        { cause: err },
      )
    }
  }
}

function parseBody(text: string): unknown {
  if (!text) return null
  try {
    return JSON.parse(text)
  } catch {
    return text
  }
}

/** One argument for the shell: the loop's are ours (paths, a uuid, a URL), quoted all the same. */
function shellWord(value: string): string {
  return `'${value.replace(/'/g, `'\\''`)}'`
}
