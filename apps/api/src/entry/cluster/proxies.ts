import type { TestSessionRunner } from '@awaitstep/codegen'
import type { Connection, ConnectionRefresh } from '@awaitstep/db'
import type { AuthRateLimitStorage } from '../../auth/config.js'
import type { LocalDevHost } from '../../lib/local-dev-host.js'
import type { SharedLimit, SharedLimits } from '../../lib/shared-limit.js'
import type { IpcClient } from './ipc-client.js'
import { createBudget } from '../../middleware/rate-limit.js'
import {
  createAuthLimitStore,
  SHARED_LIMIT_NAMES,
  type ConsumeResult,
  type SharedLimitName,
  type SharedLimitNumbers,
} from './main-answers.js'

/** The runner methods every runner has. */
export const REQUIRED_RUNNER_METHODS = [
  'start',
  'trigger',
  'instanceStatus',
  'sendEvent',
  'logs',
  'stop',
] as const

/** The ones a runner may leave out; the API answers 501 for a missing one. */
export const OPTIONAL_RUNNER_METHODS = [
  'instanceSteps',
  'terminate',
  'isLive',
  'startSchedules',
  'stopSchedules',
] as const

export type RunnerMethod =
  (typeof REQUIRED_RUNNER_METHODS)[number] | (typeof OPTIONAL_RUNNER_METHODS)[number]

export const RUNNER_METHODS: readonly RunnerMethod[] = [
  ...REQUIRED_RUNNER_METHODS,
  ...OPTIONAL_RUNNER_METHODS,
]

/** What a proxy must answer without asking: the runner's fixed properties and which methods it has. */
export interface RunnerDescription {
  runtime: TestSessionRunner['runtime']
  provider?: string
  pooled?: boolean
  replaces?: boolean
  runsCalls?: boolean
  /** Works on the graph alone, so it is asked in this process. */
  testDatabases?: TestSessionRunner['testDatabases']
  optional: readonly (typeof OPTIONAL_RUNNER_METHODS)[number][]
  /** Synchronous in the interface, so worked out here: it must name sessions as the real runner does. */
  containerId: (sessionId: string) => string
}

/** A runner's description, read off an instance of the same class the background worker runs. */
export function describeRunner(runner: TestSessionRunner): RunnerDescription {
  return {
    runtime: runner.runtime,
    ...(runner.provider !== undefined && { provider: runner.provider }),
    ...(runner.pooled !== undefined && { pooled: runner.pooled }),
    ...(runner.replaces !== undefined && { replaces: runner.replaces }),
    ...(runner.runsCalls !== undefined && { runsCalls: runner.runsCalls }),
    ...(runner.testDatabases !== undefined && { testDatabases: runner.testDatabases }),
    optional: OPTIONAL_RUNNER_METHODS.filter((name) => typeof runner[name] === 'function'),
    containerId: (sessionId) => runner.containerId(sessionId),
  }
}

/** A runner whose sessions live in the background worker: every call is asked there. */
export function createRunnerProxy(
  client: IpcClient,
  description: RunnerDescription,
): TestSessionRunner {
  const ask =
    (method: RunnerMethod) =>
    (...args: unknown[]) =>
      client.call('background', `runner.${method}`, args)
  const proxy: Record<string, unknown> = {
    runtime: description.runtime,
    ...(description.provider !== undefined && { provider: description.provider }),
    ...(description.pooled !== undefined && { pooled: description.pooled }),
    ...(description.replaces !== undefined && { replaces: description.replaces }),
    ...(description.runsCalls !== undefined && { runsCalls: description.runsCalls }),
    ...(description.testDatabases !== undefined && { testDatabases: description.testDatabases }),
    containerId: description.containerId,
  }
  for (const method of REQUIRED_RUNNER_METHODS) proxy[method] = ask(method)
  for (const method of description.optional) proxy[method] = ask(method)
  if (description.optional.includes('isLive')) {
    // Never throws, by its contract: a runner that cannot find out says live.
    proxy['isLive'] = (...args: unknown[]) =>
      client.call<boolean>('background', 'runner.isLive', args).catch(() => true)
  }
  return proxy as unknown as TestSessionRunner
}

export const LOCAL_DEV_METHODS = [
  'start',
  'current',
  'stop',
  'trigger',
  'instance',
  'logs',
] as const satisfies readonly (keyof LocalDevHost)[]

/** A local-dev host in the background worker. */
export function createLocalDevProxy(client: IpcClient): LocalDevHost {
  const host: Record<string, unknown> = {}
  for (const method of LOCAL_DEV_METHODS) {
    host[method] = (...args: unknown[]) => client.call('background', `localDev.${method}`, args)
  }
  return host as unknown as LocalDevHost
}

/**
 * Limits counted once in the main process for every request worker. When
 * main cannot be reached (it is gone, and this worker with it), each falls
 * back to a count in this worker, so a limit never lapses.
 */
export function createSharedLimitsProxy(
  client: IpcClient,
  limits: SharedLimitNumbers,
): SharedLimits {
  const limit = (name: SharedLimitName): SharedLimit => {
    const local = createBudget(limits[name])
    return {
      take: (key, cost = 1) =>
        client
          .call<boolean>('main', 'limit.take', [name, key, cost])
          .catch(() => local.take(key, cost)),
    }
  }
  return Object.fromEntries(SHARED_LIMIT_NAMES.map((name) => [name, limit(name)])) as SharedLimits
}

/**
 * better-auth's rate-limit storage, counted in main for every request worker,
 * so its sign-in, two-factor and passkey limits hold for the whole install.
 * When main cannot be reached, this worker counts on its own.
 */
export function createAuthRateLimitStorage(client: IpcClient): AuthRateLimitStorage {
  const local = createAuthLimitStore()
  return {
    consume: (key, rule) =>
      client
        .call<ConsumeResult>('main', 'auth.consume', [key, rule])
        .catch(() => local.consume(key, rule)),
  }
}

/**
 * Renews a connection's OAuth token in the background worker, one refresh at
 * a time per connection for the whole install: a rotating refresh token spent
 * twice marks the connection invalid. Only a connection that needs renewing
 * is sent; if the background worker cannot be reached, the read goes on with
 * the token it has.
 */
export function createConnectionRefreshProxy(
  client: IpcClient,
  needsRefresh: (connection: Connection) => boolean,
): ConnectionRefresh {
  return async (connection) => {
    if (!needsRefresh(connection)) return null
    return client
      .call<Awaited<ReturnType<ConnectionRefresh>>>('background', 'connection.refresh', [
        connection,
      ])
      .catch(() => null)
  }
}

/** The web-hop secret every request worker shares, from main. */
export function fetchWebHopSecret(client: IpcClient): Promise<string> {
  return client.call<string>('main', 'hop.secret', [])
}
