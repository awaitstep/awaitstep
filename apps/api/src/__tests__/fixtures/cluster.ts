import type { ClusterMessage, IpcPort } from '../../entry/cluster/protocol.js'
import { createMainAnswers, type MainAnswersOptions } from '../../entry/cluster/main-answers.js'
import {
  Supervisor,
  type SupervisorDeps,
  type WorkerHandle,
  type WorkerRole,
} from '../../entry/cluster/supervisor.js'

/** The web-hop secret main hands out in these tests. */
export const HOP_SECRET = 'hop-secret-for-tests'

/** One forked worker in memory: main's handle on it and its own end of the channel. */
export interface FakeWorker {
  role: WorkerRole
  port: IpcPort
  /** Ends the worker as a crash or a kill would. */
  exit(code: number | null, signal?: string | null): void
  alive: boolean
}

/**
 * The supervisor over workers that live in this process. Messages are
 * structured-cloned and delivered on a later tick, as over a real channel, so
 * anything that would not cross (a function) fails here too.
 */
export function inMemoryCluster(options: {
  /** Sets up each worker as it is forked, respawns included: serve calls, say ready. */
  onFork: (worker: FakeWorker) => void
  limits?: MainAnswersOptions['limits']
}) {
  const workers: FakeWorker[] = []
  const killed: number[] = []
  const exits: number[] = []
  const logs: string[] = []
  let started = 0

  const fork = (role: WorkerRole): WorkerHandle => {
    const toWorker: ((message: ClusterMessage) => void)[] = []
    const toMain: ((message: ClusterMessage) => void)[] = []
    const exitListeners: ((code: number | null, signal: string | null) => void)[] = []
    const deliver = (listeners: ((message: ClusterMessage) => void)[], message: ClusterMessage) => {
      if (!worker.alive) throw new Error('channel closed')
      const copy = structuredClone(message)
      setImmediate(() => {
        if (worker.alive) for (const listener of listeners) listener(copy)
      })
    }
    const worker: FakeWorker = {
      role,
      alive: true,
      port: {
        send: (message) => deliver(toMain, message),
        onMessage: (listener) => toWorker.push(listener),
      },
      exit(code, signal = null) {
        if (!worker.alive) return
        worker.alive = false
        setImmediate(() => {
          for (const listener of exitListeners) listener(code, signal)
        })
      },
    }
    workers.push(worker)
    const handle: WorkerHandle = {
      pid: workers.length,
      send: (message) => deliver(toWorker, message),
      onMessage: (listener) => toMain.push(listener),
      onExit: (listener) => exitListeners.push(listener),
      terminate: () => worker.exit(0, 'SIGTERM'),
    }
    // After main has attached its listeners, as cluster.fork's caller does.
    setImmediate(() => options.onFork(worker))
    return handle
  }

  const supervisor = new Supervisor({
    fork,
    killGroup: (pid) => killed.push(pid),
    answer: createMainAnswers({
      limits: options.limits ?? {
        signIn: { windowMs: 60_000, max: 5 },
        signInAddress: { windowMs: 60_000, max: 3 },
        runReports: { windowMs: 60_000, max: 100 },
      },
      webHopSecret: HOP_SECRET,
    }),
    log: { info: (m) => logs.push(m), warn: (m) => logs.push(m), error: (m) => logs.push(m) },
    exit: (code) => exits.push(code),
    onStarted: () => started++,
    shutdownGraceMs: 50,
    restartDelayMs: 5,
  } satisfies SupervisorDeps)

  return {
    supervisor,
    workers,
    killed,
    exits,
    logs,
    startedCount: () => started,
    live: (role: WorkerRole) => workers.filter((w) => w.role === role && w.alive),
  }
}

/** Lets every queued message and exit be delivered. */
export async function settle(rounds = 20): Promise<void> {
  for (let i = 0; i < rounds; i++) await new Promise((resolve) => setImmediate(resolve))
}
