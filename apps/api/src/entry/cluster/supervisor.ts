import {
  backgroundUnavailable,
  encodeError,
  type CallMessage,
  type ClusterMessage,
  type EncodedError,
} from './protocol.js'

export type WorkerRole = 'http' | 'background'

/** Main's handle on one forked worker. */
export interface WorkerHandle {
  readonly pid: number | undefined
  send(message: ClusterMessage): void
  onMessage(listener: (message: ClusterMessage) => void): void
  onExit(listener: (code: number | null, signal: string | null) => void): void
  /** Asks the worker to stop, the way a container stop asks the main process. */
  terminate(): void
}

export interface SupervisorDeps {
  fork(role: WorkerRole): WorkerHandle
  /** Stops a process group the background worker started. */
  killGroup(pid: number): void
  /** Answers a request worker's call to main itself; throws for one it does not know. */
  answer(method: string, args: readonly unknown[]): unknown
  log: { info(message: string): void; warn(message: string): void; error(message: string): void }
  exit(code: number): void
  /** Called once, when every worker of the first start is ready. */
  onStarted?(): void
  /** How long shutdown waits for workers before it exits anyway. */
  shutdownGraceMs?: number
  /** The first wait before starting again a worker that failed to start; it doubles, to a cap. */
  restartDelayMs?: number
}

interface Child {
  role: WorkerRole
  handle: WorkerHandle
  ready: boolean
}

interface Relayed {
  from: Child
  id: number
}

const SHUTDOWN_GRACE_MS = 10_000
const RESTART_DELAY_MS = 1_000
const MAX_RESTART_DELAY_MS = 30_000

const ROLE_NAMES: Record<WorkerRole, string> = { http: 'request', background: 'background' }

/**
 * The self-host entry's main process: starts the request workers and the one
 * background worker, starts again any that crash, and passes calls between
 * them. It answers the calls that need one count for every worker, and holds
 * the process groups the background worker has running.
 *
 * Until the first start is complete, a worker that ends before it said it was
 * ready fails the whole start, as a single process would. After that, a
 * running install never stops for one: the worker is started again, waiting
 * longer after each failed start (a database restarting, say).
 */
export class Supervisor {
  private readonly deps: SupervisorDeps
  private readonly children = new Set<Child>()
  private background: Child | null = null
  /** Calls waiting for the background worker to be ready. */
  private queued: { from: Child; message: CallMessage }[] = []
  private readonly relayed = new Map<number, Relayed>()
  private nextRelayId = 1
  private readonly groups = new Set<number>()
  private started = false
  private firstStart = 0
  private readonly failedStarts: Record<WorkerRole, number> = { http: 0, background: 0 }
  private readonly restarts = new Set<ReturnType<typeof setTimeout>>()
  private stopping = false
  private exitCode = 0

  constructor(deps: SupervisorDeps) {
    this.deps = deps
  }

  start(httpWorkers: number): void {
    this.firstStart = httpWorkers + 1
    this.spawn('background')
    for (let i = 0; i < httpWorkers; i++) this.spawn('http')
  }

  /** The process groups the background worker reported running. */
  runningGroups(): number[] {
    return [...this.groups]
  }

  shutdown(code = 0): void {
    if (this.stopping) return
    this.stopping = true
    this.exitCode = code
    for (const timer of this.restarts) clearTimeout(timer)
    this.restarts.clear()
    if (this.children.size === 0) {
      this.finish(code)
      return
    }
    for (const child of this.children) child.handle.terminate()
    const timer = setTimeout(() => {
      this.deps.log.warn('Workers did not stop in time; exiting')
      this.finish(code)
    }, this.deps.shutdownGraceMs ?? SHUTDOWN_GRACE_MS)
    timer.unref?.()
  }

  private finish(code: number): void {
    this.stopGroups()
    this.deps.exit(code)
  }

  private spawn(role: WorkerRole): void {
    const child: Child = { role, handle: this.deps.fork(role), ready: false }
    this.children.add(child)
    if (role === 'background') this.background = child
    child.handle.onMessage((message) => this.onMessage(child, message))
    child.handle.onExit((code, signal) => this.onExit(child, code, signal))
  }

  private onMessage(child: Child, message: ClusterMessage): void {
    switch (message.type) {
      case 'ready':
        this.onReady(child)
        return
      case 'track':
        // A group id signals a whole group: 0 is main's own, 1 everything this
        // user runs. Only a real process's id is kept.
        if (child === this.background && isGroupId(message.pid)) this.groups.add(message.pid)
        return
      case 'untrack':
        if (child === this.background) this.groups.delete(message.pid)
        return
      case 'reply':
        if (child === this.background) this.forwardReply(message.id, message)
        return
      case 'call':
        if (child.role === 'http') this.onCall(child, message)
        return
    }
  }

  private onReady(child: Child): void {
    if (child.ready) return
    child.ready = true
    this.failedStarts[child.role] = 0
    if (child === this.background) this.flushQueue()
    if (!this.started && --this.firstStart === 0) {
      this.started = true
      this.deps.onStarted?.()
    }
  }

  private onCall(from: Child, message: CallMessage): void {
    if (message.target === 'main') {
      try {
        const value = this.deps.answer(message.method, message.args)
        send(from, { type: 'reply', id: message.id, ok: true, value })
      } catch (err) {
        this.reply(from, message.id, encodeError(err))
      }
      return
    }
    if (this.background?.ready) this.relay(from, message)
    else if (this.background) this.queued.push({ from, message })
    // Between a crash and the restart: nothing to wait for yet.
    else this.reply(from, message.id, backgroundUnavailable())
  }

  private relay(from: Child, message: CallMessage): void {
    const id = this.nextRelayId++
    this.relayed.set(id, { from, id: message.id })
    send(this.background!, { ...message, id })
  }

  private flushQueue(): void {
    const queued = this.queued
    this.queued = []
    for (const { from, message } of queued) {
      if (this.children.has(from)) this.relay(from, message)
    }
  }

  private forwardReply(relayId: number, message: Extract<ClusterMessage, { type: 'reply' }>): void {
    const relayed = this.relayed.get(relayId)
    if (!relayed) return
    this.relayed.delete(relayId)
    if (this.children.has(relayed.from)) send(relayed.from, { ...message, id: relayed.id })
  }

  private reply(to: Child, id: number, error: EncodedError): void {
    send(to, { type: 'reply', id, ok: false, error })
  }

  private onExit(child: Child, code: number | null, signal: string | null): void {
    this.children.delete(child)
    if (child === this.background) this.onBackgroundExit()
    for (const [id, relayed] of this.relayed) {
      if (relayed.from === child) this.relayed.delete(id)
    }
    this.queued = this.queued.filter((entry) => entry.from !== child)

    if (this.stopping) {
      if (this.children.size === 0) this.finish(this.exitCode)
      return
    }
    const how = signal ? `signal ${signal}` : `code ${code}`
    const name = ROLE_NAMES[child.role]
    if (!child.ready && !this.started) {
      this.deps.log.error(`The ${name} worker failed to start (${how}); stopping`)
      this.shutdown(1)
      return
    }
    if (child.ready) {
      this.deps.log.warn(`The ${name} worker stopped (${how}); starting a new one`)
      this.spawn(child.role)
      return
    }
    const failed = ++this.failedStarts[child.role]
    const base = this.deps.restartDelayMs ?? RESTART_DELAY_MS
    const delay = Math.min(MAX_RESTART_DELAY_MS, base * 2 ** (failed - 1))
    this.deps.log.warn(
      `The ${name} worker failed to start (${how}); trying again in ${Math.round(delay / 1000)}s`,
    )
    const timer = setTimeout(() => {
      this.restarts.delete(timer)
      if (!this.stopping) this.spawn(child.role)
    }, delay)
    this.restarts.add(timer)
  }

  /**
   * Its sessions are their own process groups and outlive it: stopped here,
   * before a new background worker starts and writes their records off. The
   * calls it never answered, and the ones waiting for it, fail as a restart
   * worth retrying.
   */
  private onBackgroundExit(): void {
    this.background = null
    this.stopGroups()
    for (const [id, relayed] of this.relayed) {
      this.relayed.delete(id)
      if (this.children.has(relayed.from)) {
        this.reply(relayed.from, relayed.id, backgroundUnavailable())
      }
    }
    const queued = this.queued
    this.queued = []
    for (const { from, message } of queued) {
      if (this.children.has(from)) this.reply(from, message.id, backgroundUnavailable())
    }
  }

  private stopGroups(): void {
    for (const pid of this.groups) {
      try {
        this.deps.killGroup(pid)
      } catch {
        // Already gone.
      }
    }
    this.groups.clear()
  }
}

function isGroupId(pid: unknown): pid is number {
  return typeof pid === 'number' && Number.isInteger(pid) && pid > 1
}

/** A worker that has gone takes no message; its exit is handled on its own. */
function send(child: Child, message: ClusterMessage): void {
  try {
    child.handle.send(message)
  } catch {
    // The channel closed: the worker is exiting.
  }
}
