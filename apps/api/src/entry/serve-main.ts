import { availableParallelism } from 'node:os'
import { createLogger } from '../lib/logger.js'
import { SIGN_IN_LINKS_PER_ADDRESS, SIGN_IN_LINKS_WINDOW_MS } from '../auth/config.js'
import { REPORTS_PER_MINUTE } from '../lib/run-reports.js'
import { Supervisor, type SupervisorDeps } from './cluster/supervisor.js'
import { forkWorker, killGroup } from './cluster/node-ports.js'
import { logServeNotices } from './serve-http.js'
import { openServeSetup } from './serve-setup.js'
import { workerCountFromEnv } from './serve-config.js'

/**
 * The shared limits' numbers: the in-memory limits they stand over, so the
 * whole install allows what one process did. The Workers entry takes the same
 * three from its rate-limit bindings (wrangler.jsonc).
 */
export const SHARED_LIMITS: SupervisorDeps['limits'] = {
  // better-auth's own rule for /sign-in/magic-link (auth/config.ts).
  signIn: { windowMs: 60_000, max: 5 },
  signInAddress: { windowMs: SIGN_IN_LINKS_WINDOW_MS, max: SIGN_IN_LINKS_PER_ADDRESS },
  runReports: { windowMs: 60_000, max: REPORTS_PER_MINUTE },
}

/**
 * The main process: migrates, says the startup notices once, then starts the
 * request workers and the background worker and looks after them.
 */
export async function startMain(appRoot: string): Promise<void> {
  const logger = createLogger('app')
  const workers = workerCountFromEnv(process.env, availableParallelism())

  const setup = await openServeSetup({ appRoot, migrate: true })
  await logServeNotices(appRoot, setup)
  await setup.close()

  if (workers.cappedFrom !== undefined) {
    logger.warn(
      `WORKERS=${workers.cappedFrom} is more than this machine's ${workers.count} CPUs: starting ${workers.count}`,
    )
  }
  const supervisor = new Supervisor({
    fork: forkWorker,
    killGroup,
    limits: SHARED_LIMITS,
    log: {
      info: (message) => logger.info(message),
      warn: (message) => logger.warn(message),
      error: (message) => logger.error(message),
    },
    exit: (code) => process.exit(code),
  })
  supervisor.start(workers.count)
  logger.info(
    `Starting ${workers.count} request worker${workers.count === 1 ? '' : 's'} and a background worker`,
  )
  logger.info(`API on http://localhost:${setup.apiPort}, web on http://localhost:${setup.webPort}`)
  logger.info(`Open ${setup.baseURL}`)

  const shutdown = () => supervisor.shutdown(0)
  process.on('SIGTERM', shutdown)
  process.on('SIGINT', shutdown)
}
