import { availableParallelism } from 'node:os'
import { randomBytes } from 'node:crypto'
import { createLogger } from '../lib/logger.js'
import { Supervisor } from './cluster/supervisor.js'
import { createMainAnswers } from './cluster/main-answers.js'
import { forkWorker, killGroup } from './cluster/node-ports.js'
import { logServeNotices } from './serve-http.js'
import { openServeSetup } from './serve-setup.js'
import { SHARED_LIMITS, workerCountFromEnv } from './serve-config.js'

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
  // The terminal closing.
  process.on('SIGHUP', shutdown)
}
