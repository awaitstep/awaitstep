import type { Context } from 'hono'
import { streamSSE } from 'hono/streaming'
import type { WorkflowProvider } from '@awaitstep/codegen'
import type { RunTrackerTarget } from '@awaitstep/db'
import type { AppEnv } from '../types.js'
import { errorForLog } from '../lib/log-error.js'
import { createLogger } from '../lib/logger.js'
import { resolveProvider } from '../lib/provider-resolver.js'
import { canFlush, flushTracker } from '../lib/run-flush.js'
import { streamRun } from '../lib/run-stream.js'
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
 * Every event comes from a read of the database, every 2 s: a run's record is what its own tracker
 * delivered, and nothing of it is read from its provider. While the stream is open the tracker is asked
 * to deliver now before each read (lib/run-stream.ts), so a viewer waits on no pace but the read's.
 */
export function runStreamRoute(sends: 'signals' | 'data') {
  return async (c: Context<AppEnv>) => {
    const db = c.get('db')
    const workflow = c.get('workflow')
    if (!workflow) return c.json({ error: 'Not found' }, 404)
    const runId = c.req.param('runId')!
    const organizationId = c.get('organizationId')

    // That it is this workflow's run, and where its tracker is asked: one read, the workflow checked in it.
    const tracker = await db.getRunTracker(runId, workflow.id, organizationId)
    if (!tracker) return c.json({ error: 'Run not found' }, 404)
    // Asked only whether there is a stream: none is opened, since nothing would read it.
    if (c.req.method === 'HEAD') return c.body(null, 200, { 'Content-Type': 'text/event-stream' })
    const place = (c.get('apiKey') ? keyPlaces : places).take(c.get('userId'), organizationId)
    if (!place) {
      return c.json({ error: 'Too many runs are open at once. Close one and try again.' }, 429)
    }
    const stillAllowed = c.get('stillAllowed')
    const provider = trackerProvider(tracker)
    const flush = { reports: c.get('runReports'), publicFetch: c.get('publicFetch') }

    return streamSSE(c, async (stream) => {
      const viewer = new AbortController()
      stream.onAbort(() => viewer.abort())
      let eventId = 0
      try {
        await streamRun({
          read: (seen) => db.getRunStateWithSteps(runId, workflow.id, seen),
          ...(provider && {
            nudge: () =>
              flushTracker(flush, provider, {
                organizationId,
                workflowId: workflow.id,
                kind: workflow.kind,
                target: tracker,
              }),
          }),
          send: (event, data) =>
            stream.writeSSE({ id: String(eventId++), event, data: JSON.stringify(data) }),
          beat: async () => {
            if (!place.renew()) throw new Error('This stream’s place was given away')
            await stream.write(': beat\n\n')
          },
          signal: viewer.signal,
          mayRead: stillAllowed,
          data: sends === 'data',
          onError: (error) => log.warn('Run stream read failed', { runId, ...errorForLog(error) }),
        })
      } finally {
        place.giveBack()
      }
    })
  }
}

/** The provider the run's tracker is asked through; none when the run has no account, or no way to ask. */
function trackerProvider(tracker: RunTrackerTarget): WorkflowProvider | null {
  if (!tracker.provider) return null
  try {
    const provider = resolveProvider(tracker.provider)
    return canFlush(provider) ? provider : null
  } catch {
    return null
  }
}
