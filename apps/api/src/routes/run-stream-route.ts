import type { Context } from 'hono'
import { streamSSE } from 'hono/streaming'
import type { RunSyncTarget } from '@awaitstep/db'
import type { AppEnv } from '../types.js'
import { errorForLog } from '../lib/log-error.js'
import { createLogger } from '../lib/logger.js'
import { NOT_YET, runWatchFor, streamRun } from '../lib/run-stream.js'
import { syncRunById } from '../lib/run-sync.js'
import { runView } from '../lib/run-view-read.js'
import { streamPlaces } from '../lib/stream-places.js'

const log = createLogger('runs')

const places = streamPlaces()
// Counted apart: what a key holds open takes no place from the people in the dashboard.
const keyPlaces = streamPlaces()

/**
 * A run's live events as SSE, for one viewer, for as long as they may read it
 * (then `ended`). `signals` says that something moved: `run` for status moves,
 * `step` per step whose status or attempts moved. `data` carries the run as
 * its page shows it: its `record` and `steps`. Either ends with `done` once
 * the run has, or `timeout` at the stream's cap.
 *
 * Every event comes from a read of the run through its provider, written
 * through to the DB so the stream and the background loop share one truth.
 * Where the provider can push a run's changes and this runtime can open a
 * socket, the run is read when it changes; otherwise every 2 s
 * (lib/run-stream.ts).
 */
export function runStreamRoute(sends: 'signals' | 'data') {
  return async (c: Context<AppEnv>) => {
    const db = c.get('db')
    const workflow = c.get('workflow')
    if (!workflow) return c.json({ error: 'Not found' }, 404)
    const runId = c.req.param('runId')!
    const organizationId = c.get('organizationId')

    // Only that it is this workflow's run: the workflow is checked in the read.
    if (!(await db.getRunDetail(runId, workflow.id))) {
      return c.json({ error: 'Run not found' }, 404)
    }
    // Asked only whether there is a stream: none is opened, since nothing would read it.
    if (c.req.method === 'HEAD') return c.body(null, 200, { 'Content-Type': 'text/event-stream' })
    const place = (c.get('apiKey') ? keyPlaces : places).take(c.get('userId'), organizationId)
    if (!place) {
      return c.json({ error: 'Too many runs are open at once. Close one and try again.' }, 429)
    }
    const openSocket = c.get('openSocket')
    const emails = c.get('emails')
    const stillAllowed = c.get('stillAllowed')

    return streamSSE(c, async (stream) => {
      const viewer = new AbortController()
      stream.onAbort(() => viewer.abort())
      let eventId = 0
      // The run and its account as the last read found them: what the watcher is opened on.
      let target: RunSyncTarget | undefined
      try {
        await streamRun({
          read: async () => {
            let notYet = false
            const detail = await syncRunById(db, runId, workflow.id, organizationId, {
              emails,
              onTarget: (found) => (target = found),
              onNotYet: () => (notYet = true),
            })
            return notYet ? NOT_YET : detail
          },
          watch: () => (target ? runWatchFor(target, openSocket) : null),
          send: (event, data) =>
            stream.writeSSE({ id: String(eventId++), event, data: JSON.stringify(data) }),
          beat: async () => {
            if (!place.renew()) throw new Error('This stream’s place was given away')
            await stream.write(': beat\n\n')
          },
          signal: viewer.signal,
          mayRead: stillAllowed,
          ...(sends === 'data' && {
            data: { view: (detail) => runView(db, runId, workflow.id, target, detail) },
          }),
          onError: (error) => log.warn('Run stream read failed', { runId, ...errorForLog(error) }),
          onFallback: (reason, error) =>
            log.warn('Run stream went back to polling', {
              runId,
              reason,
              ...(error !== undefined && errorForLog(error)),
            }),
        })
      } finally {
        place.giveBack()
      }
    })
  }
}
