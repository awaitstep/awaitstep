import type { TestSessionHandle, TestSessionRunner } from '@awaitstep/codegen'
import type { LocalDevHost } from '../../lib/local-dev-host.js'
import { encodeError, type CallMessage, type IpcPort, type TrackMessage } from './protocol.js'
import { LOCAL_DEV_METHODS, RUNNER_METHODS } from './proxies.js'

type Report = (message: TrackMessage) => void

function processGroup(value: string | number | null | undefined): number | null {
  const pid = Number(value)
  return Number.isInteger(pid) && pid > 0 ? pid : null
}

/**
 * The runner, telling main of every session process it starts and stops.
 * Sessions are their own process groups, so they outlive this worker; main
 * stops the ones still running when it dies.
 */
export function trackingRunner(runner: TestSessionRunner, report: Report): TestSessionRunner {
  const wrapped: Record<string, unknown> = {
    runtime: runner.runtime,
    ...(runner.provider !== undefined && { provider: runner.provider }),
    ...(runner.pooled !== undefined && { pooled: runner.pooled }),
    ...(runner.replaces !== undefined && { replaces: runner.replaces }),
    containerId: (sessionId: string) => runner.containerId(sessionId),
  }
  for (const method of RUNNER_METHODS) {
    const fn = runner[method]
    if (typeof fn === 'function') wrapped[method] = fn.bind(runner)
  }
  wrapped['start'] = async (...args: Parameters<TestSessionRunner['start']>) => {
    const started = await runner.start(...args)
    const pid = processGroup(started.processId)
    if (pid) report({ type: 'track', pid })
    return started
  }
  wrapped['stop'] = async (handle: TestSessionHandle) => {
    try {
      await runner.stop(handle)
    } finally {
      const pid = processGroup(handle.processId)
      if (pid) report({ type: 'untrack', pid })
    }
  }
  return wrapped as unknown as TestSessionRunner
}

/** The local-dev host, telling main of the one process it runs. */
export function trackingLocalDevHost(host: LocalDevHost, report: Report): LocalDevHost {
  let running: number | null = null
  const forget = () => {
    if (running) report({ type: 'untrack', pid: running })
    running = null
  }
  return {
    ...host,
    async start(input) {
      const started = await host.start(input)
      if (started.ok) {
        const pid = processGroup(started.session.pid)
        if (pid) {
          running = pid
          report({ type: 'track', pid })
        }
      }
      return started
    },
    async stop(owner) {
      const stopped = await host.stop(owner)
      if (stopped) forget()
      return stopped
    },
    async stopAll() {
      await host.stopAll()
      forget()
    },
  }
}

function methodOf(target: object, name: string, allowed: readonly string[]) {
  if (!allowed.includes(name)) return null
  const fn = (target as Record<string, unknown>)[name]
  return typeof fn === 'function' ? (fn as (...args: unknown[]) => unknown).bind(target) : null
}

/** Answers the calls main relays from request workers. Only the listed methods can be called. */
export function serveBackgroundCalls(
  port: IpcPort,
  deps: { runner: TestSessionRunner; localDevHost: LocalDevHost },
): void {
  const resolve = (message: CallMessage) => {
    const [scope, name = ''] = message.method.split('.', 2)
    if (scope === 'runner') return methodOf(deps.runner, name, RUNNER_METHODS)
    if (scope === 'localDev') return methodOf(deps.localDevHost, name, LOCAL_DEV_METHODS)
    return null
  }
  port.onMessage(async (message) => {
    if (message.type !== 'call') return
    const fn = resolve(message)
    if (!fn) {
      port.send({
        type: 'reply',
        id: message.id,
        ok: false,
        error: { name: 'Error', message: `Unknown call: ${message.method}` },
      })
      return
    }
    try {
      const value = await fn(...message.args)
      port.send({ type: 'reply', id: message.id, ok: true, value })
    } catch (err) {
      port.send({ type: 'reply', id: message.id, ok: false, error: encodeError(err) })
    }
  })
}
