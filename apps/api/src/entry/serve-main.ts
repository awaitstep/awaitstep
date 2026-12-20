import { availableParallelism } from 'node:os'
import { randomBytes } from 'node:crypto'
import { createLogger } from '../lib/logger.js'
import { SIGN_IN_LINKS_PER_ADDRESS, SIGN_IN_LINKS_WINDOW_MS } from '../auth/config.js'
import { REPORTS_PER_MINUTE } from '../lib/run-reports.js'
import { Supervisor } from './cluster/supervisor.js'
import { createMainAnswers, type MainAnswersOptions } from './cluster/main-answers.js'
import { forkWorker, killGroup } from './cluster/node-ports.js'
import { logServeNotices } from './serve-http.js'
import { openServeSetup } from './serve-setup.js'
import { workerCountFromEnv } from './serve-config.js'

/**
 * The shared limits' numbers: the in-memory limits they stand over, so these
 * three allow across every request worker what one process did. The Workers
 * entry takes the same three from its rate-limit bindings (wrangler.jsonc).
 * better-auth's own limits are counted in main as well. The rest stay per
 * worker (the email budgets, the per-route limits): brakes on floods, looser
 * by the number of workers, as they are per isolate on Workers.
 */
export const SHARED_LIMITS: MainAnswersOptions['limits'] = {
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
      process.env['WORKERS']?.trim()
        ? `WORKERS=${workers.cappedFrom} is more than this machine's ${workers.count} CPUs: starting ${workers.count}`
        : `This machine has ${workers.count} CPU${workers.count === 1 ? '' : 's'}: starting ${workers.count} request worker${workers.count === 1 ? '' : 's'}`,
    )
  }
  const supervisor = new Supervisor({
    fork: forkWorker,
    killGroup,
    answer: createMainAnswers({
      limits: SHARED_LIMITS,
      // Made here, sent only to request workers over their IPC channels:
      // never in the environment, which processes they start would inherit.
      webHopSecret: randomBytes(32).toString('hex'),
    }),
    log: {
      info: (message) => logger.info(message),
      warn: (message) => logger.warn(message),
      error: (message) => logger.error(message),
    },
    exit: (code) => process.exit(code),
    onStarted: () => {
      logger.info(`API running on http://localhost:${setup.apiPort}`)
      logger.info(`Web running on http://localhost:${setup.webPort}`)
      logger.info(`Open ${setup.baseURL}`)
    },
  })
  logger.info(
    `Starting ${workers.count} request worker${workers.count === 1 ? '' : 's'} and a background worker`,
  )
  supervisor.start(workers.count)

  const shutdown = () => supervisor.shutdown(0)
  process.on('SIGTERM', shutdown)
  process.on('SIGINT', shutdown)
}
