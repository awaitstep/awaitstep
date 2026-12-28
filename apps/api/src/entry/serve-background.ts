import {
  NodeTestSessionRunner,
  releaseClaimedPorts,
  clearLeftNodeTestSessions,
} from '@awaitstep/provider-cloudflare'
import { createLogger } from '../lib/logger.js'
import { startAlertLoop } from '../lib/alerts/index.js'
import { notificationAlerts } from './serve-alerts.js'
import { emailFromEnv } from './serve-email.js'
import { maintenanceOptionsFromEnv, startMaintenanceLoop } from '../lib/maintenance.js'
import { abandonStaleNodeSessions, startTestSessionReaper } from '../lib/test-sessions.js'
import { resolveTestSessionLimits } from '../lib/test-session-policy.js'
import { testSessionLimitsFromEnv } from '../lib/test-session-env.js'
import { createInProcessLocalDevHost } from '../lib/local-dev-host.js'
import { useExtensionProviders } from '../lib/provider-registry.js'
import {
  processGroupReporter,
  serveBackgroundCalls,
  watchedLocalDevHost,
} from './cluster/background.js'
import { killGroup } from './cluster/node-ports.js'
import type { IpcPort } from './cluster/protocol.js'
import type { ServeSetup } from './serve-setup.js'

/**
 * The background worker: the one place test sessions and local dev run, and
 * the loops that must run once (maintenance, due alerts, the test-session
 * reaper). It
 * serves no port; request workers reach it through the main process.
 * Returns what stops it.
 */
export async function startBackgroundWorker(port: IpcPort, setup: ServeSetup): Promise<() => void> {
  const logger = createLogger('app')
  const { db, imageStore } = setup
  // Local dev finds its provider by name, as the request workers' createApp does.
  useExtensionProviders(setup.extensions)

  // Reported as each is spawned, before it is ready: a start this worker
  // never finishes is still stopped if it dies.
  const groups = processGroupReporter((message) => port.send(message))
  const runner = new NodeTestSessionRunner({ processGroups: groups.watcher })
  const localDevHost = watchedLocalDevHost(createInProcessLocalDevHost(), groups.watcher)

  // Before anything reaps: the previous run's sessions name processes that
  // are not this one's, and those numbers get reused. Any still running are
  // found by their command and ended. A background worker started
  // again after a crash lands here too, once main has stopped its processes.
  // Starts sent while it was coming up reserved their sessions after this
  // process began, and wait for it: those are kept.
  const abandoned = await abandonStaleNodeSessions(
    db,
    processStartedAt(),
    clearLeftNodeTestSessions,
  )
  if (abandoned > 0) {
    logger.info(`Wrote off ${abandoned} test session(s) left by a previous run`)
  }

  serveBackgroundCalls(port, {
    runner,
    localDevHost,
    ...(setup.refreshConnection && { refreshConnection: setup.refreshConnection }),
  })
  const alerts = notificationAlerts(process.env, {
    ...emailFromEnv(setup.baseURL, logger),
    extensions: setup.extensions,
  })
  const stopMaintenance = startMaintenanceLoop(db, imageStore, {
    ...maintenanceOptionsFromEnv(process.env),
    alerts,
  })
  const stopAlerts = startAlertLoop(db, alerts)
  // Disposable workers cost nothing here, but they still hold ports and
  // directories; the same loop keeps them from outliving their window.
  const stopTestSessionReaper = startTestSessionReaper(
    {
      db,
      runner,
      limits: resolveTestSessionLimits(testSessionLimitsFromEnv(process.env)),
    },
    30_000,
  )

  return () => {
    stopMaintenance()
    stopAlerts()
    stopTestSessionReaper()
    // Main stops these too when this worker ends; here they also stop when
    // main is gone and cannot.
    for (const pid of groups.running()) {
      try {
        killGroup(pid)
      } catch {
        // Already gone.
      }
    }
    // Claims only describe this process's in-flight starts.
    releaseClaimedPorts()
  }
}

/** When this process began: before any start it will serve was reserved. */
function processStartedAt(): string {
  return new Date(performance.timeOrigin).toISOString()
}
