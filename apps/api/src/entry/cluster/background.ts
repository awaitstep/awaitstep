import type { ConnectionRefresh } from '@awaitstep/db'
import type { ProcessGroupWatcher, TestSessionRunner } from '@awaitstep/codegen'
import type { LocalDevHost } from '../../lib/local-dev-host.js'
import { encodeError, type CallMessage, type IpcPort, type TrackMessage } from './protocol.js'
import { LOCAL_DEV_METHODS, RUNNER_METHODS } from './proxies.js'

/**
 * Tells main of every process group this worker starts and stops, and keeps
 * the same list here. Sessions and local dev are their own groups and
 * outlive this worker: main stops the ones still running when it dies, and
 * this worker stops them itself when main is gone.
 */
export function processGroupReporter(send: (message: TrackMessage) => void) {
  const running = new Set<number>()
  const watcher: ProcessGroupWatcher = {
    started(pid) {
      running.add(pid)
      send({ type: 'track', pid })
    },
    stopped(pid) {
      running.delete(pid)
      send({ type: 'untrack', pid })
    },
  }
  return { watcher, running: () => [...running] }
}

/** The local-dev host, with the process it starts reported to `watcher`. */
export function watchedLocalDevHost(
  host: LocalDevHost,
  watcher: ProcessGroupWatcher,
): LocalDevHost {
  return {
    ...host,
    start: (input) =>
      host.start({ ...input, options: { ...input.options, processGroups: watcher } }),
  }
}

function methodOf(target: object, name: string, allowed: readonly string[]) {
  if (!allowed.includes(name)) return null
  const fn = (target as Record<string, unknown>)[name]
  return typeof fn === 'function' ? (fn as (...args: unknown[]) => unknown).bind(target) : null
}

export interface BackgroundDeps {
  runner: TestSessionRunner
  localDevHost: LocalDevHost
  /** Renews OAuth tokens for every request worker, so one refresh token is never spent twice. */
  refreshConnection?: ConnectionRefresh
}

/** Answers the calls main relays from request workers. Only the listed methods can be called. */
export function serveBackgroundCalls(port: IpcPort, deps: BackgroundDeps): void {
  const resolve = (message: CallMessage) => {
    if (typeof message.method !== 'string' || !Array.isArray(message.args)) return null
    const [scope, name = ''] = message.method.split('.', 2)
    if (scope === 'runner') return methodOf(deps.runner, name, RUNNER_METHODS)
    if (scope === 'localDev') return methodOf(deps.localDevHost, name, LOCAL_DEV_METHODS)
    if (message.method === 'connection.refresh' && deps.refreshConnection) {
      return deps.refreshConnection as (...args: unknown[]) => unknown
    }
    return null
  }
  // Nothing a call carries ends this worker: every org's sessions run here.
  port.onMessage(async (message) => {
    if (message.type !== 'call') return
    try {
      const fn = resolve(message)
      if (!fn) {
        port.send({
          type: 'reply',
          id: message.id,
          ok: false,
          error: { name: 'Error', message: `Unknown call: ${String(message.method)}` },
        })
        return
      }
      const value = await fn(...message.args)
      port.send({ type: 'reply', id: message.id, ok: true, value })
    } catch (err) {
      try {
        port.send({ type: 'reply', id: message.id, ok: false, error: encodeError(err) })
      } catch {
        // The channel closed: main is gone, and this worker stops with it.
      }
    }
  })
}
