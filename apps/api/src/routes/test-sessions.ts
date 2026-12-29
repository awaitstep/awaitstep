import { readSessionManifest } from '../lib/test-session-manifest.js'
import { graphHash } from '../lib/graph-hash.js'
import { Hono } from 'hono'
import { streamSSE } from 'hono/streaming'
import { z } from 'zod'
import type { Context } from 'hono'
import {
  BAD_EVENT_TYPE,
  BAD_INSTANCE_ID,
  TestSessionRefusal,
  isEventType,
  isInstanceId,
  type StartedTestSessionHandle,
  type TestSessionResponse,
  type TestSessionRunner,
} from '@awaitstep/codegen'
import type { TestSession } from '@awaitstep/db'
import type { AppEnv } from '../types.js'
import { followTestSession, instanceEvent, instanceSettled } from '../lib/test-session-stream.js'
import { zValidator } from '../lib/validation.js'
import { testSessionCutoffs, type TestSessionLimits } from '../lib/test-session-policy.js'
import { readSessionSchedules, scheduleFires } from '../lib/test-session-schedules.js'
import {
  resolveTestSession,
  useTestSession,
  sessionHandle,
  startTestSession,
  stopTestSession,
  type TestSessionDeps,
} from '../lib/test-sessions.js'

const MAX_PAYLOAD_BYTES = 102_400 // 100 KB, as for a deployed trigger

const payloadSchema = z
  .unknown()
  .optional()
  .refine((value) => value === undefined || JSON.stringify(value).length <= MAX_PAYLOAD_BYTES, {
    message: `Payload must be under ${MAX_PAYLOAD_BYTES / 1024} KB`,
  })

const triggerSchema = z.object({ payload: payloadSchema })

const instanceParamSchema = z.object({
  sessionId: z.string(),
  instanceId: z.string().refine(isInstanceId, { message: BAD_INSTANCE_ID }),
})

const sendEventSchema = z.object({
  type: z.string().refine(isEventType, { message: BAD_EVENT_TYPE }),
  payload: payloadSchema,
})

const startQuerySchema = z.object({
  stopOthers: z.enum(['true', 'false']).optional(),
})

const streamQuerySchema = z.object({
  after: z.string().max(64).optional(),
  instanceId: z.string().refine(isInstanceId, { message: BAD_INSTANCE_ID }).optional(),
})

/**
 * Routes addressed by workflow. Mounted once, under `/workflows`.
 *
 * Split from the session routes deliberately: one router mounted at both
 * prefixes also answered at `/workflows/test-sessions/...`, a path the scope
 * guards never named, so a read-only key could trigger and stop sessions
 * there.
 */
export const workflowTestSessions = new Hono<AppEnv>()

/** Routes addressed by session id. Mounted once, at the router root. */
export const testSessions = new Hono<AppEnv>()

/**
 * What a session looks like to a client: never the container id or the
 * process, which are ours to act on and meaningless to anyone else.
 */
function serialize(session: TestSession, runner: TestSessionRunner) {
  const built = readSessionManifest(session.files)
  return {
    id: session.id,
    workflowId: session.workflowId,
    versionId: session.versionId,
    runtime: session.runtime,
    status: session.status,
    error: session.error,
    createdAt: session.createdAt,
    lastUsedAt: session.lastUsedAt,
    files: built.files,
    graphHash: built.graphHash,
    callsNotRun: built.callsNotRun,
    schedules: scheduleState(session),
    /** What the runner can show and do for one instance, beyond status and send-event. */
    capabilities: {
      steps: typeof runner.instanceSteps === 'function',
      terminate: typeof runner.terminate === 'function',
      schedules: runsSchedules(runner),
    },
  }
}

const runsSchedules = (runner: TestSessionRunner) =>
  typeof runner.startSchedules === 'function' && typeof runner.stopSchedules === 'function'

/** How many upcoming fires a session reports: the panel moves "Next run" on through them. */
const UPCOMING_FIRES = 10

/**
 * Whether the session fires its schedules, and its next fires (ISO, at most
 * ten): null when its code holds none. Running ends with its last fire, or
 * with the session.
 */
function scheduleState(
  session: TestSession,
  now: number = Date.now(),
): { running: boolean; upcoming: string[] } | null {
  const schedules = readSessionSchedules(session.schedules)
  if (schedules.length === 0) return null
  const until = session.schedulesUntil
  const upcoming =
    session.status === 'running' && until !== null && until >= now
      ? scheduleFires(schedules, now, until, UPCOMING_FIRES).map((fire) =>
          new Date(fire.at).toISOString(),
        )
      : []
  return { running: upcoming.length > 0, upcoming }
}

function deps(c: {
  get: (key: 'db' | 'testSessionRunner' | 'testSessionLimits') => unknown
}): TestSessionDeps | null {
  const runner = c.get('testSessionRunner') as TestSessionRunner | undefined
  if (!runner) return null
  return {
    db: c.get('db') as TestSessionDeps['db'],
    runner,
    limits: c.get('testSessionLimits') as TestSessionLimits,
  }
}

// ── Start / re-attach ──────────────────────────────────

workflowTestSessions.post(
  '/:workflowId/test-sessions',
  zValidator('query', startQuerySchema),
  async (c) => {
    const workflow = c.get('workflow')
    if (!workflow) return c.json({ error: 'Not found' }, 404)
    const context = deps(c)
    if (!context) return c.json({ error: 'Test sessions are not available here' }, 501)

    const userId = c.get('userId')
    const projectId = c.get('projectId')
    const stopOthers = c.req.valid('query').stopOthers === 'true'
    // The sessions in the way may sit in projects the key cannot reach: only
    // the person, signed in, stops them this way.
    if (stopOthers && c.get('apiKey')) {
      return c.json(
        {
          error:
            'An access key can’t stop other test sessions; stop one with DELETE /test-sessions/:id',
        },
        403,
      )
    }

    // A live session is handed back rather than refused (the cap would turn a
    // second click into an error about the very session asked for), but only
    // when it runs the code that would be built now; startTestSession decides.
    const result = await startTestSession({
      ...context,
      workflow,
      organizationId: c.get('organizationId'),
      projectId,
      userId,
      stopOthers,
      ...(c.get('nodeRegistry') && { nodeRegistry: c.get('nodeRegistry') }),
    })
    if (!result.ok) {
      if (result.retryAfterSeconds !== undefined) {
        c.header('Retry-After', String(Math.max(1, Math.ceil(result.retryAfterSeconds))))
      }
      return c.json(
        { error: result.error, ...(result.details !== undefined && { details: result.details }) },
        result.status as 400,
      )
    }
    if (result.reused) {
      return c.json({ session: serialize(result.session, context.runner), reused: true })
    }
    return c.json({ session: serialize(result.session, context.runner), reused: false }, 201)
  },
)

workflowTestSessions.get('/:workflowId/test-sessions', async (c) => {
  const workflow = c.get('workflow')
  if (!workflow) return c.json({ error: 'Not found' }, 404)
  const context = deps(c)
  if (!context) return c.json({ session: null })

  const session = await context.db.getLiveTestSessionForWorkflow(
    workflow.id,
    c.get('userId'),
    testSessionCutoffs(context.limits),
  )
  return c.json({ session: session ? serialize(session, context.runner) : null })
})

/**
 * A runner call that threw. A refusal (a limit, a session that is no longer
 * the runner's) is said as the runner put it; anything else is the runner
 * failing.
 */
async function runnerFailure(
  c: Context<AppEnv>,
  context: TestSessionDeps,
  session: TestSession,
  err: unknown,
) {
  if (err instanceof TestSessionRefusal) {
    if (err.retryAfterSeconds !== undefined) {
      c.header('Retry-After', String(Math.max(1, Math.ceil(err.retryAfterSeconds))))
    }
    // The runner no longer has it: the record says so too, or the next
    // start would hand this session back as live.
    if (err.status === 410) {
      await stopTestSession(context, session, 'stopped', { error: err.message })
    }
    return c.json({ error: err.message }, err.status as 429)
  }
  const message = err instanceof Error ? err.message : 'Couldn’t reach the test session'
  return c.json({ error: message }, 502)
}

// ── Trigger ────────────────────────────────────────────

testSessions.post(
  '/test-sessions/:sessionId/trigger',
  zValidator('json', triggerSchema),
  async (c) => {
    const context = deps(c)
    if (!context) return c.json({ error: 'Test sessions are not available here' }, 501)

    // Triggering is a use of the session: found and kept alive by one statement.
    const resolved = await useTestSession(
      context,
      c.req.param('sessionId'),
      c.get('userId'),
      c.get('projectId'),
      c.get('workspaceId'),
    )
    if (!resolved.ok) return c.json({ error: resolved.error }, resolved.status as 404)

    const { session } = resolved
    try {
      const response = await context.runner.trigger(
        sessionHandle(session) as StartedTestSessionHandle,
        c.req.valid('json').payload ?? {},
      )
      return c.json({ status: response.status, body: response.body })
    } catch (err) {
      return runnerFailure(c, context, session, err)
    }
  },
)

// ── Stream ─────────────────────────────────────────────

/** Logs, and one instance's status and steps when the client names it (`followTestSession`). */
testSessions.get(
  '/test-sessions/:sessionId/stream',
  zValidator('query', streamQuerySchema),
  async (c) => {
    const context = deps(c)
    if (!context) return c.json({ error: 'Test sessions are not available here' }, 501)

    const resolved = await resolveTestSession(
      context,
      c.req.param('sessionId'),
      c.get('userId'),
      c.get('projectId'),
      c.get('workspaceId'),
    )
    if (!resolved.ok) return c.json({ error: resolved.error }, resolved.status as 404)

    const { session } = resolved
    const { after, instanceId } = c.req.valid('query')
    const userId = c.get('userId')
    const handle = sessionHandle(session) as StartedTestSessionHandle

    return streamSSE(c, async (stream) => {
      let open = true
      stream.onAbort(() => {
        open = false
      })
      let eventId = 0
      await followTestSession({
        deps: context,
        session,
        userId,
        handle,
        ...(after !== undefined && { after }),
        ...(instanceId !== undefined && { instanceId }),
        send: (event, data) =>
          stream.writeSSE({ id: String(eventId++), event, data: JSON.stringify(data) }),
        isOpen: () => open,
      })
    })
  },
)

// ── One instance as JSON ───────────────────────────────

const NO_SUCH_INSTANCE = 'No such run in this test session'

const logsQuerySchema = z.object({
  after: z.string().max(64).optional(),
  at: z.literal('end').optional(),
})

/**
 * The session's logs after `after` as JSON, for a client that can't hold the
 * stream open (an agent app). `at=end` sends only the cursor at their end:
 * read before a trigger, it starts that run's own logs. Reading changes
 * nothing, so it writes nothing.
 */
testSessions.get(
  '/test-sessions/:sessionId/logs',
  zValidator('query', logsQuerySchema),
  async (c) => {
    const context = deps(c)
    if (!context) return c.json({ error: 'Test sessions are not available here' }, 501)

    const resolved = await resolveTestSession(
      context,
      c.req.param('sessionId'),
      c.get('userId'),
      c.get('projectId'),
      c.get('workspaceId'),
    )
    if (!resolved.ok) return c.json({ error: resolved.error }, resolved.status as 404)

    const { session } = resolved
    try {
      const { after, at } = c.req.valid('query')
      const page = await context.runner.logs(
        sessionHandle(session) as StartedTestSessionHandle,
        after,
      )
      return c.json({ entries: at === 'end' ? [] : page.entries, cursor: page.cursor })
    } catch (err) {
      return runnerFailure(c, context, session, err)
    }
  },
)

/**
 * One run of the session as JSON, for a client that can't hold the stream
 * open: its status and steps, as the stream's `instance` event, and whether
 * it has settled. A poll, so it writes nothing: the trigger used the session.
 */
testSessions.get(
  '/test-sessions/:sessionId/instances/:instanceId',
  zValidator('param', instanceParamSchema),
  async (c) => {
    const context = deps(c)
    if (!context) return c.json({ error: 'Test sessions are not available here' }, 501)

    const { sessionId, instanceId } = c.req.valid('param')
    const resolved = await resolveTestSession(
      context,
      sessionId,
      c.get('userId'),
      c.get('projectId'),
      c.get('workspaceId'),
    )
    if (!resolved.ok) return c.json({ error: resolved.error }, resolved.status as 404)

    const { session } = resolved
    const handle = sessionHandle(session) as StartedTestSessionHandle
    try {
      const [status, steps] = await Promise.all([
        context.runner.instanceStatus(handle, instanceId),
        context.runner.instanceSteps?.(handle, instanceId),
      ])
      if (status.status === 404) return c.json({ error: NO_SUCH_INSTANCE }, 404)
      return c.json({
        instance: instanceEvent(status.body, steps),
        settled: instanceSettled(status.body, steps),
      })
    } catch (err) {
      return runnerFailure(c, context, session, err)
    }
  },
)

// ── One instance: send an event, terminate ─────────────

/**
 * Whether the session's build has a Wait for Event step to send to. The
 * session says so itself: it may run changes no version has. Where it doesn't,
 * its version's graph is the build's only while it is the graph the session
 * was built from: a save onto an undeployed version keeps the id.
 */
async function waitsForEvents(
  context: TestSessionDeps,
  session: TestSession,
): Promise<'yes' | 'no' | 'behind'> {
  const built = readSessionManifest(session.files)
  if (built.waitsForEvent) return 'yes'
  // A session whose workflow is gone has no version left either: they go together.
  if (!session.versionId || !session.workflowId) return 'no'
  const version = await context.db.getWorkflowVersion(session.workflowId, session.versionId)
  if (!version) return 'no'
  let waits: boolean
  try {
    const ir = JSON.parse(version.ir) as { nodes?: { type?: unknown }[] }
    waits = (ir.nodes ?? []).some((node) => node.type === 'wait_for_event')
  } catch {
    return 'no'
  }
  if (!waits) return 'no'
  return built.graphHash === null || built.graphHash === graphHash(version.ir) ? 'yes' : 'behind'
}

/** The runner's answer for one instance: its 404 is ours to say, the rest passes through. */
function instanceAnswer(c: Context<AppEnv>, response: TestSessionResponse) {
  if (response.status === 404) return c.json({ error: NO_SUCH_INSTANCE }, 404)
  return c.json({ status: response.status, body: response.body })
}

testSessions.post(
  '/test-sessions/:sessionId/instances/:instanceId/events',
  zValidator('param', instanceParamSchema),
  zValidator('json', sendEventSchema),
  async (c) => {
    const context = deps(c)
    if (!context) return c.json({ error: 'Test sessions are not available here' }, 501)

    const { sessionId, instanceId } = c.req.valid('param')
    const resolved = await useTestSession(
      context,
      sessionId,
      c.get('userId'),
      c.get('projectId'),
      c.get('workspaceId'),
    )
    if (!resolved.ok) return c.json({ error: resolved.error }, resolved.status as 404)

    const { session } = resolved
    const waits = await waitsForEvents(context, session)
    // Without a wait the self-hosted worker has no send-event route, and the
    // request would start a new run instead.
    if (waits === 'no') {
      return c.json({ error: 'This workflow has no Wait for Event step to send an event to' }, 400)
    }
    if (waits === 'behind') {
      return c.json(
        { error: 'The graph changed since this session started. Restart it to send events.' },
        409,
      )
    }

    const { type, payload } = c.req.valid('json')
    try {
      const response = await context.runner.sendEvent(
        sessionHandle(session) as StartedTestSessionHandle,
        instanceId,
        type,
        payload ?? {},
      )
      return instanceAnswer(c, response)
    } catch (err) {
      return runnerFailure(c, context, session, err)
    }
  },
)

testSessions.post(
  '/test-sessions/:sessionId/instances/:instanceId/terminate',
  zValidator('param', instanceParamSchema),
  async (c) => {
    const context = deps(c)
    if (!context) return c.json({ error: 'Test sessions are not available here' }, 501)
    const terminate = context.runner.terminate?.bind(context.runner)
    if (!terminate) {
      return c.json(
        { error: 'This test runner can’t end one run. Stop ends the whole session.' },
        501,
      )
    }

    const { sessionId, instanceId } = c.req.valid('param')
    const resolved = await useTestSession(
      context,
      sessionId,
      c.get('userId'),
      c.get('projectId'),
      c.get('workspaceId'),
    )
    if (!resolved.ok) return c.json({ error: resolved.error }, resolved.status as 404)

    const { session } = resolved
    try {
      const response = await terminate(
        sessionHandle(session) as StartedTestSessionHandle,
        instanceId,
      )
      return instanceAnswer(c, response)
    } catch (err) {
      return runnerFailure(c, context, session, err)
    }
  },
)

// ── Schedules ──────────────────────────────────────────

const NO_SCHEDULES =
  'This test session’s code has no schedules. Add one to the Trigger node, save, and start a new session.'

/**
 * Start schedule: the session fires its own code's schedules at their
 * times, as a deploy would, until Stop schedule or the session ends. What
 * fires is what the session was built with, never the request.
 */
testSessions.post('/test-sessions/:sessionId/schedules', async (c) => {
  const context = deps(c)
  if (!context) return c.json({ error: 'Test sessions are not available here' }, 501)
  const { runner } = context
  if (!runsSchedules(runner)) {
    return c.json({ error: 'This test session runtime can’t run schedules' }, 501)
  }

  const userId = c.get('userId')
  const resolved = await resolveTestSession(
    context,
    c.req.param('sessionId'),
    userId,
    c.get('projectId'),
    c.get('workspaceId'),
  )
  if (!resolved.ok) return c.json({ error: resolved.error }, resolved.status as 404)
  const { session } = resolved

  const schedules = readSessionSchedules(session.schedules)
  if (schedules.length === 0) return c.json({ error: NO_SCHEDULES }, 409)
  // As far ahead as a session can live: the fires end with it whatever is left.
  const now = Date.now()
  const fires = scheduleFires(schedules, now, now + context.limits.maxLifetimeMs)
  if (fires.length === 0) {
    return c.json({ error: 'None of its schedules fire while a test session can run' }, 409)
  }

  const handle = sessionHandle(session) as StartedTestSessionHandle
  try {
    await runner.startSchedules!(handle, fires)
  } catch (err) {
    return runnerFailure(c, context, session, err)
  }
  const until = fires[fires.length - 1]!.at
  const updated = await context.db.setTestSessionSchedules(
    session.id,
    userId,
    until,
    testSessionCutoffs(context.limits),
  )
  if (!updated) {
    // It ended while the fires were being set: whatever the runner made for
    // them meanwhile (a workspace, a container) ends too. Stop is idempotent.
    await runner.stop(handle).catch(() => {})
    return c.json({ error: 'Test session has stopped' }, 410)
  }
  return c.json({ session: serialize(updated, runner) })
})

/** Stop schedule: no more fires; the session stays up. Stopping twice is fine. */
testSessions.delete('/test-sessions/:sessionId/schedules', async (c) => {
  const context = deps(c)
  if (!context) return c.json({ error: 'Test sessions are not available here' }, 501)
  const { runner } = context
  if (!runsSchedules(runner)) {
    return c.json({ error: 'This test session runtime can’t run schedules' }, 501)
  }

  const userId = c.get('userId')
  const resolved = await resolveTestSession(
    context,
    c.req.param('sessionId'),
    userId,
    c.get('projectId'),
    c.get('workspaceId'),
  )
  if (!resolved.ok) return c.json({ error: resolved.error }, resolved.status as 404)
  const { session } = resolved

  try {
    await runner.stopSchedules!(sessionHandle(session) as StartedTestSessionHandle)
  } catch (err) {
    return runnerFailure(c, context, session, err)
  }
  const updated = await context.db.setTestSessionSchedules(
    session.id,
    userId,
    null,
    testSessionCutoffs(context.limits),
  )
  if (!updated) return c.json({ error: 'Test session has stopped' }, 410)
  return c.json({ session: serialize(updated, runner) })
})

// ── Stop ───────────────────────────────────────────────

testSessions.delete('/test-sessions/:sessionId', async (c) => {
  const context = deps(c)
  if (!context) return c.json({ error: 'Test sessions are not available here' }, 501)

  const userId = c.get('userId')
  const found = await context.db.getOwnedTestSession(
    c.req.param('sessionId'),
    userId,
    c.get('projectId'),
    testSessionCutoffs(context.limits),
    c.get('workspaceId'),
    // Someone who can no longer edit there may still end what they started.
    { toStop: true },
  )
  if (!found) return c.json({ error: 'Not found' }, 404)

  // stopTestSession declines a session that already finished — its process
  // id and port belong to something else by now.
  await stopTestSession(context, found.session, 'stopped', { userId })
  return c.json({ status: 'stopped' })
})
