import { createBudget, type Budget } from '../../middleware/rate-limit.js'
import {
  backgroundUnavailable,
  type CallMessage,
  type ClusterMessage,
  type EncodedError,
} from './protocol.js'
import { SHARED_LIMIT_NAMES, type SharedLimitName } from './proxies.js'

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
  limits: Record<SharedLimitName, { windowMs: number; max: number }>
  log: { info(message: string): void; warn(message: string): void; error(message: string): void }
  exit(code: number): void
  /** How long shutdown waits for workers before it exits anyway. */
  shutdownGraceMs?: number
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

const ROLE_NAMES: Record<WorkerRole, string> = { http: 'request', background: 'background' }

/**
 * The self-host entry's main process: starts the request workers and the one
 * background worker, starts again any that crash, and passes calls between
 * them. It holds the counts for the shared limits and the process groups the
 * background worker has running, and nothing else.
 *
 * A worker that ends before it said it was ready failed to start: the whole
 * start fails, as a single process would, rather than restarting forever.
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
  private readonly budgets: Record<SharedLimitName, Budget>
  private stopping = false
  private exitCode = 0

  constructor(deps: SupervisorDeps) {
    this.deps = deps
    this.budgets = Object.fromEntries(
      SHARED_LIMIT_NAMES.map((name) => [name, createBudget(deps.limits[name])]),
    ) as Record<SharedLimitName, Budget>
  }

  start(httpWorkers: number): void {
    this.spawnBackground()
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

  private spawnBackground(): void {
    this.background = this.spawn('background')
  }

  private spawn(role: WorkerRole): Child {
    const child: Child = { role, handle: this.deps.fork(role), ready: false }
    this.children.add(child)
    child.handle.onMessage((message) => this.onMessage(child, message))
    child.handle.onExit((code, signal) => this.onExit(child, code, signal))
    return child
  }

  private onMessage(child: Child, message: ClusterMessage): void {
    switch (message.type) {
      case 'ready':
        child.ready = true
        if (child === this.background) this.flushQueue()
        return
      case 'track':
        if (child === this.background) this.groups.add(message.pid)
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

  private onCall(from: Child, message: CallMessage): void {
    if (message.target === 'main') {
      this.answerMain(from, message)
      return
    }
    if (this.background?.ready) this.relay(from, message)
    else this.queued.push({ from, message })
  }

  private answerMain(from: Child, message: CallMessage): void {
    const [name, key] = message.args as [unknown, unknown]
    if (
      message.method !== 'limit.take' ||
      typeof key !== 'string' ||
      !SHARED_LIMIT_NAMES.includes(name as SharedLimitName)
    ) {
      this.reply(from, message.id, { name: 'Error', message: `Unknown call: ${message.method}` })
      return
    }
    const value = this.budgets[name as SharedLimitName].take(key, 1)
    send(from, { type: 'reply', id: message.id, ok: true, value })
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
    if (!child.ready) {
      this.deps.log.error(`The ${ROLE_NAMES[child.role]} worker failed to start (${how}); stopping`)
      this.shutdown(1)
      return
    }
    this.deps.log.warn(`The ${ROLE_NAMES[child.role]} worker stopped (${how}); starting a new one`)
    if (child.role === 'background') this.spawnBackground()
    else this.spawn('http')
  }

  /**
   * Its sessions are their own process groups and outlive it: stopped here,
   * before a new background worker starts and writes their records off. The
   * calls it never answered fail as a restart worth retrying.
   */
  private onBackgroundExit(): void {
    this.background = null
    this.stopGroups()
    for (const [id, relayed] of this.relayed) {
      this.relayed.delete(id)
      if (this.children.has(relayed.from))
        this.reply(relayed.from, relayed.id, backgroundUnavailable())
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

/** A worker that has gone takes no message; its exit is handled on its own. */
function send(child: Child, message: ClusterMessage): void {
  try {
    child.handle.send(message)
  } catch {
    // The channel closed: the worker is exiting.
  }
}
