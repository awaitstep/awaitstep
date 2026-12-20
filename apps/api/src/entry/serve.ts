import cluster from 'node:cluster'
import { resolve, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { NodeTestSessionRunner } from '@awaitstep/provider-cloudflare'
import { createLogger } from '../lib/logger.js'
import { createIpcClient } from './cluster/ipc-client.js'
import { processPort, ROLE_ENV } from './cluster/node-ports.js'
import {
  createLocalDevProxy,
  createRunnerProxy,
  createSharedLimitsProxy,
  describeRunner,
} from './cluster/proxies.js'
import { startBackgroundWorker } from './serve-background.js'
import { startHttpServer } from './serve-http.js'
import { startMain } from './serve-main.js'
import { openServeSetup } from './serve-setup.js'

/**
 * The self-host entry. One file, run three ways: the main process (started
 * by `node`), and the workers it forks from the same file — request workers
 * serving both ports, and one background worker for test sessions, local dev
 * and the loops that run once. `WORKERS` sets how many request workers.
 */
const appRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../../../..')

async function startRequestWorker(): Promise<void> {
  const port = processPort()
  const client = createIpcClient(port)
  const setup = await openServeSetup({ appRoot, migrate: false })
  await startHttpServer({
    appRoot,
    setup,
    // Named and described as the background worker's runner, which this
    // one only reads: it starts nothing.
    testSessionRunner: createRunnerProxy(client, describeRunner(new NodeTestSessionRunner())),
    localDevHost: createLocalDevProxy(client),
    sharedLimits: createSharedLimitsProxy(client),
  })
  port.send({ type: 'ready' })
  stopWith(() => {})
}

async function startBackground(): Promise<void> {
  const port = processPort()
  const setup = await openServeSetup({ appRoot, migrate: false })
  const stop = await startBackgroundWorker(port, setup)
  port.send({ type: 'ready' })
  stopWith(stop)
}

/**
 * A worker stops when main asks (SIGTERM) or when main is gone. Ctrl-C
 * reaches every process in the terminal's group: main handles it and stops
 * the workers in order, so a worker does not end on it alone.
 */
function stopWith(stop: () => void): void {
  const end = () => {
    stop()
    process.exit(0)
  }
  process.on('SIGTERM', end)
  process.on('disconnect', end)
  process.on('SIGINT', () => {})
}

function start(): Promise<void> {
  if (cluster.isPrimary) return startMain(appRoot)
  return process.env[ROLE_ENV] === 'background' ? startBackground() : startRequestWorker()
}

// One readable line. Left unhandled, Node prints the throwing source line —
// in the bundled build that is the whole minified file, and the message
// itself scrolls out of `docker logs`.
// A rejection nothing caught, or an exception nothing handled, still ends the
// process as Node's default does — but logged through the redacting logger:
// Node's own print would show its text (a database URL, an account id) raw.
process.on('unhandledRejection', (reason: unknown) => {
  createLogger('app').error('Unhandled rejection', reason)
  process.exit(1)
})
process.on('uncaughtException', (err: Error) => {
  createLogger('app').error('Uncaught exception', err)
  process.exit(1)
})

start().catch((err: unknown) => {
  createLogger('app').error(`Startup failed: ${err instanceof Error ? err.message : String(err)}`)
  process.exit(1)
})
