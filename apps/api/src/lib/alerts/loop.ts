import type { DatabaseAdapter } from '@awaitstep/db'
import { errorForLog } from '../log-error.js'
import { createLogger } from '../logger.js'
import type { Alerts } from './types.js'

const log = createLogger('alerts')

/**
 * Sends what is due every minute, for a server with no schedule of its own:
 * second tries, and what a process that ended had left. Returns what stops it.
 */
export function startAlertLoop(
  db: DatabaseAdapter,
  alerts: Pick<Alerts, 'sendDue'>,
  intervalMs = 60_000,
): () => void {
  let sending = false
  const tick = async () => {
    if (sending) return
    sending = true
    try {
      await alerts.sendDue(db)
    } catch (error) {
      log.error('Due alerts were not sent', errorForLog(error))
    } finally {
      sending = false
    }
  }
  void tick()
  const timer = setInterval(() => void tick(), intervalMs)
  timer.unref?.()
  return () => clearInterval(timer)
}
