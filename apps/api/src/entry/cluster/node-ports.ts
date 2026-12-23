import cluster from 'node:cluster'
import { isClusterMessage, type ClusterMessage, type IpcPort } from './protocol.js'
import type { WorkerHandle, WorkerRole } from './supervisor.js'

/** The variable a forked worker reads to know its role. */
export const ROLE_ENV = 'AWAITSTEP_ROLE'

/** This worker's channel to the main process. */
export function processPort(): IpcPort {
  return {
    send(message) {
      // A closed channel means main is gone: the worker is about to exit.
      if (!process.connected || !process.send) return false
      process.send(message, undefined, undefined, () => {})
      return true
    },
    onMessage(listener) {
      process.on('message', (message: unknown) => {
        if (isClusterMessage(message)) listener(message)
      })
    },
  }
}

let configured = false

/** Forks this entry again as a worker in `role`. */
export function forkWorker(role: WorkerRole): WorkerHandle {
  if (!configured) {
    // Structured clone, not JSON: a bundle's bytes and `undefined` cross intact.
    cluster.setupPrimary({ serialization: 'advanced' })
    configured = true
  }
  const worker = cluster.fork({ [ROLE_ENV]: role })
  // A send to a worker that has just died fails later, as an 'error' event:
  // unheard, it would end main and the whole install. Its exit is handled.
  worker.on('error', () => {})
  return {
    get pid() {
      return worker.process.pid
    },
    send(message: ClusterMessage) {
      if (worker.isConnected()) worker.send(message)
    },
    onMessage(listener) {
      worker.on('message', (message: unknown) => {
        if (isClusterMessage(message)) listener(message)
      })
    },
    onExit(listener) {
      worker.on('exit', (code, signal) => listener(code, signal))
    },
    terminate() {
      worker.process.kill('SIGTERM')
    },
  }
}

/**
 * Kills a process group: a test session or local dev started its worker as
 * one. Outright, since whoever calls this is about to exit or start over, and
 * `wrangler dev` can ignore a SIGTERM no one is left to follow up.
 */
export function killGroup(pid: number): void {
  process.kill(-pid, 'SIGKILL')
}
