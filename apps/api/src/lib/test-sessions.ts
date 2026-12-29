import { nanoid } from 'nanoid'
import { NO_VERSION_MESSAGE } from './blank-source.js'
import type { DatabaseAdapter, TestSession, WorkflowScope } from '@awaitstep/db'
import {
  GenerateInputError,
  TestSessionRefusal,
  type StartedTestSessionHandle,
  type TestSessionHandle,
  type TestSessionRunner,
  type TestSessionStart,
} from '@awaitstep/codegen'
import { sessionSchedulesOf } from './test-session-schedules.js'
import {
  callsNotRunIn,
  waitsForEventIn,
  readSessionManifest,
  sessionManifest,
} from './test-session-manifest.js'
import { splitEnvVars } from '@awaitstep/codegen'
import type { AppNodeRegistry } from './node-registry.js'
import { prepareWorkflow, isPrepareError } from './workflow-prepare.js'
import { testDatabasesFor } from './test-databases.js'
import { testSessionSourceHash } from './test-session-source.js'
import {
  expiryMessage,
  quotaWindowStart,
  testSessionCutoffs,
  testSessionStartRefusal,
  type TestSessionLimits,
} from './test-session-policy.js'

/** Everything the session operations need, resolved once per request. */
export interface TestSessionDeps {
  db: DatabaseAdapter
  runner: TestSessionRunner
  limits: TestSessionLimits
}

export interface StartTestSessionInput extends TestSessionDeps {
  workflow: WorkflowScope
  organizationId: string
  projectId: string
  userId: string
  nodeRegistry?: AppNodeRegistry
  /**
   * Stop the user's other sessions that are in the way of this one, rather
   * than refusing. The dashboard's Start asks for this; the route refuses it
   * from an access key, whose maker's sessions may sit beyond the key's scope.
   */
  stopOthers?: boolean
}

export type StartTestSessionResult =
  | { ok: true; session: TestSession; reused: boolean }
  | {
      ok: false
      status: number
      error: string
      details?: unknown
      /** When the same start may work: the response's `Retry-After`. */
      retryAfterSeconds?: number
    }

/** A runner turning a start away for lack of room: capacity, with nothing of the session's started. */
function hadNoRoom(err: unknown): boolean {
  return err instanceof TestSessionRefusal && err.status === 429
}

/** As good as no cap, and still a number the reservation's query can compare with. */
const NO_TOTAL_CAP = 1_000_000

/**
 * The limits a start is held to with this runner. The cap on everyone's live
 * sessions together protects a pool of containers; a runner whose sessions
 * hold none is not held to it. Zero stays zero: that is the switch that
 * stops every start.
 */
function limitsFor(runner: TestSessionRunner, limits: TestSessionLimits): TestSessionLimits {
  if (runner.pooled !== false || limits.maxConcurrentTotal === 0) return limits
  return { ...limits, maxConcurrentTotal: NO_TOTAL_CAP }
}

const OVERLAPPING_START =
  'Another test session started while this one was being built. Start it again.'

const REAP_BATCH = 20

/** The handle a runner needs, rebuilt from the stored row. */
export function sessionHandle(session: TestSession): TestSessionHandle {
  return {
    sessionId: session.id,
    containerId: session.containerId,
    processId: session.processId,
    port: session.port,
  }
}

/**
 * Stops a session's worker and records that it is finished.
 *
 * The worker is stopped first and unconditionally: the row is bookkeeping,
 * the container is the thing that costs money. A row that cannot be updated
 * afterwards is a stale record; a container that is never stopped is a bill.
 *
 * One still starting is recorded first: the stop makes its start fail, and
 * that start reads the record to say what ended it, or, having just come up,
 * must find that it may no longer go live.
 */
export async function stopTestSession(
  deps: TestSessionDeps,
  session: TestSession,
  status: 'stopped' | 'failed',
  options: { error?: string; userId?: string } = {},
): Promise<void> {
  // A session that is already finished keeps its process id and port, and
  // both get reused: acting on them again would stop whatever holds them
  // now. The record is already right, so there is nothing left to do.
  if (session.status === 'stopped' || session.status === 'failed') return

  const stop = () => deps.runner.stop(sessionHandle(session)).catch(() => {})
  const record = () =>
    deps.db.markTestSessionStopped(session.id, status, {
      ...(options.error !== undefined && { error: options.error }),
      ...(options.userId !== undefined && { userId: options.userId }),
    })
  if (session.status === 'starting') {
    try {
      await record()
    } finally {
      await stop()
    }
    return
  }
  await stop()
  await record()
}

/**
 * Stops every session past one of its cut-offs. Runs on the same interval
 * (or cron) as run sync, and again at the start of every new session: the
 * concurrency cap counts sessions that have not been stopped yet, so without
 * reaping first a user can be refused because of a session that should
 * already be gone.
 */
export async function reapTestSessions(
  deps: TestSessionDeps,
  options: { userId?: string; limit?: number } = {},
): Promise<number> {
  const cutoffs = testSessionCutoffs(deps.limits)
  const expired = await deps.db.listExpiredTestSessions(
    cutoffs,
    options.limit ?? REAP_BATCH,
    options.userId,
  )
  // In parallel: a start waits on this, and the teardowns are independent —
  // one at a time puts a container's worth of latency in front of the user
  // for every stale session in the batch.
  await Promise.allSettled(
    expired.map(({ session, expiry }) =>
      stopTestSession(deps, session, 'stopped', {
        ...(expiry && { error: expiryMessage(expiry) }),
      }),
    ),
  )
  return expired.length
}

/**
 * Stops every session for a workflow, whoever owns it — for a workflow about
 * to be deleted. Scoped to one user it would leave other members' containers
 * running with no route left to stop them: once the workflow is gone their
 * sessions answer 404 while still holding a concurrency slot.
 */
export async function stopWorkflowTestSessions(
  deps: TestSessionDeps,
  workflowId: string,
  reason: string,
): Promise<number> {
  const sessions = await deps.db.listUnfinishedTestSessionsForWorkflow(workflowId)
  await Promise.allSettled(
    sessions.map((session) => stopTestSession(deps, session, 'stopped', { error: reason })),
  )
  return sessions.length
}

const SESSION_GONE = 'Test session has stopped'

/**
 * Whether a session about to be handed back still has its worker. One that is
 * still starting has none to ask about yet, and a runner that cannot say is
 * taken at the record's word.
 */
async function workerIsLive(runner: TestSessionRunner, session: TestSession): Promise<boolean> {
  if (!runner.isLive || session.processId === null || session.port === null) return true
  return runner.isLive(sessionHandle(session) as StartedTestSessionHandle)
}

const TOO_SLOW = { status: 504, error: 'Test session took too long to start' }

/**
 * How a reservation that is no longer starting ended, as the answer to the
 * start that made it; null while it is still starting. It matters which: a
 * user who pressed Stop, or deleted the workflow, should not be told their
 * session was slow, or that the runner failed.
 */
async function endedWhileStarting(
  db: DatabaseAdapter,
  id: string,
  userId: string,
  projectId: string,
  limits: TestSessionLimits,
): Promise<{ status: number; error: string } | null> {
  const current = await db.getOwnedTestSession(id, userId, projectId, testSessionCutoffs(limits))
  if (!current || current.session.status === 'starting') return null
  if (current.session.status !== 'stopped') return TOO_SLOW
  return { status: 409, error: current.session.error ?? 'Test session was stopped while starting' }
}

/**
 * Starts a session: reap, reserve, run, publish.
 *
 * The order matters. The row is reserved before the container exists, so a
 * start that fails or never returns still leaves something the reaper can
 * find; the worker is published only once it answers. A reservation the
 * reaper has already written off cannot be activated, so the container it
 * belongs to is disposed instead of being left running under a dead row.
 */
export async function startTestSession(
  input: StartTestSessionInput,
): Promise<StartTestSessionResult> {
  const { db, runner, workflow, projectId, userId } = input
  const limits = limitsFor(runner, input.limits)
  // A session reserved after this moment came from a start that overlapped
  // this one; which of the two read the newer code is not known.
  const requestedAt = new Date().toISOString()

  if (!workflow.currentVersionId) {
    return {
      ok: false,
      status: 400,
      error: NO_VERSION_MESSAGE,
    }
  }

  // This caller's expired sessions, not everyone's: a sweep of all of them
  // can fill its batch without reaching the one actually in this user's way.
  await reapTestSessions({ db, runner, limits }, { userId })

  const prepared = await prepareWorkflow({
    db,
    workflow,
    organizationId: input.organizationId,
    projectId,
    ...(input.nodeRegistry && { nodeRegistry: input.nodeRegistry }),
    // A runner that runs one provider's deployments tests what a deploy to it
    // would build: its nodes, its checks.
    ...(runner.provider !== undefined && { provider: runner.provider }),
    // A test run goes on with a required field empty; only Deploy refuses.
    emptyRequiredFields: 'allow',
    testSession: true,
  })
  if (isPrepareError(prepared)) {
    return {
      ok: false,
      status: prepared.status,
      error: prepared.error,
      ...(prepared.details !== undefined && { details: prepared.details }),
    }
  }

  // Before anything is reserved: a start that can't work is no session, and
  // must not count toward the project's quota.
  const databases = await testDatabasesFor(db, runner, workflow.id, prepared.ir)
  if (!databases.ok) return { ok: false, status: 422, error: databases.error }

  // A live session is handed back only when it runs what would be built now:
  // the same version (the session reports which it runs) and the same code.
  // The version id alone is not enough: a save onto an undeployed version
  // keeps the id, and project files, modules and variables change without one.
  const kind = prepared.ir.kind === 'script' ? 'script' : 'workflow'
  const sourceHash = await testSessionSourceHash(
    {
      bundle: prepared.bundle,
      ir: prepared.ir,
      kind,
      workflowName: workflow.name,
      ...(prepared.envVars && { envVars: prepared.envVars }),
      ...(prepared.dependencies && { dependencies: prepared.dependencies }),
      ...(databases.connections && { testDatabases: databases.connections }),
    },
    (input) => db.fingerprint(input),
  )
  const existing = await db.getLiveTestSessionForWorkflow(
    workflow.id,
    userId,
    testSessionCutoffs(limits),
  )
  if (existing) {
    // The same graph as stored too: the editor compares the session's with
    // the saved one, and a session handed back must not read as behind.
    const builtFrom = readSessionManifest(existing.files).graphHash
    const current =
      existing.versionId === prepared.versionId &&
      existing.sourceHash === sourceHash &&
      (builtFrom === null || builtFrom === prepared.graphHash)
    if (!current && existing.createdAt > requestedAt) {
      // Another start reserved it while this one prepared, from code that
      // differs. Stopping it could put older code back, and handing it back
      // could pass older code off as current: neither, ask for a fresh start,
      // which compares against what is stored then.
      return { ok: false, status: 409, error: OVERLAPPING_START }
    }
    // The record can outlive the worker (a container the platform stopped):
    // only one that is still there is handed back.
    if (current && (await workerIsLive(runner, existing))) {
      // Reuse is use: without this the session handed back can expire a
      // moment later.
      const usedAt = new Date().toISOString()
      await db.touchTestSession(existing.id, userId, testSessionCutoffs(limits))
      return { ok: true, session: { ...existing, lastUsedAt: usedAt }, reused: true }
    }
    const ended = { error: current ? SESSION_GONE : 'Replaced by newer code', userId }
    // A runner that replaces a workflow's session at start is left to: what
    // the old one built may be what the new one runs.
    if (runner.replaces) await db.markTestSessionStopped(existing.id, 'stopped', ended)
    else await stopTestSession({ db, runner, limits }, existing, 'stopped', ended)
  }

  // Asked to, whatever else the user still has open (a tab closed on another
  // workflow) gives way, least recently used first, rather than refusing them
  // until it idles out.
  if (input.stopOthers && limits.maxConcurrentPerUser > 0) {
    const inTheWay = await db.listTestSessionsInTheWay(userId, limits.maxConcurrentPerUser - 1)
    // Only for a start the other caps would let through: a full project quota
    // or a full instance must not cost the user the session they still have.
    // (A runner refusing the build later still can; that is not known yet.)
    if (inTheWay.length > 0) {
      const usage = await db.getTestSessionUsage(projectId, userId, quotaWindowStart(limits))
      const after = {
        ...usage,
        activeForUser: 0,
        activeEverywhere: usage.activeEverywhere - inTheWay.length,
      }
      if (
        after.activeEverywhere >= limits.maxConcurrentTotal ||
        after.createdInWindow >= limits.maxPerWindowPerProject
      ) {
        const refusal = testSessionStartRefusal(after, limits)
        return { ok: false, status: refusal.status, error: refusal.error }
      }
    }
    await Promise.allSettled(
      inTheWay.map((session) =>
        stopTestSession({ db, runner, limits }, session, 'stopped', {
          // Not which: the new one may sit where the old one's readers can't see.
          error: 'Stopped: you started another test session',
          userId,
        }),
      ),
    )
  }

  const id = nanoid()
  const reserved = await db.reserveTestSession(
    {
      id,
      workflowId: workflow.id,
      versionId: prepared.versionId,
      userId,
      runtime: runner.runtime,
      containerId: runner.containerId(id),
      files: sessionManifest(
        prepared.projectFileRows,
        prepared.graphHash,
        runner.runsCalls === false ? callsNotRunIn(prepared.ir) : null,
        waitsForEventIn(prepared.ir),
      ),
      sourceHash,
      schedules: sessionSchedulesOf(prepared.ir.trigger?.schedules),
    },
    {
      cutoffs: testSessionCutoffs(limits),
      projectId,
      maxConcurrentPerUser: limits.maxConcurrentPerUser,
      maxConcurrentTotal: limits.maxConcurrentTotal,
      maxPerWindowPerProject: limits.maxPerWindowPerProject,
      quotaWindowStart: quotaWindowStart(limits),
    },
  )
  if (!reserved) {
    // The database refused it; usage only turns that into a message.
    const usage = await db.getTestSessionUsage(projectId, userId, quotaWindowStart(limits))
    const refusal = testSessionStartRefusal(usage, limits)
    return { ok: false, status: refusal.status, error: refusal.error }
  }

  const { vars, secrets } = prepared.envVars
    ? splitEnvVars(prepared.envVars, {
        exclude: (name) => prepared.adapter.isInternalEnvVar?.(name) ?? false,
      })
    : { vars: {}, secrets: {} }

  let started: TestSessionStart
  try {
    started = await runner.start(prepared.bundle, {
      sessionId: id,
      organizationId: input.organizationId,
      projectId,
      userId,
      workflowId: workflow.id,
      workflowName: workflow.name,
      kind,
      ir: prepared.ir,
      ...(prepared.dependencies && { dependencies: prepared.dependencies }),
      ...(Object.keys(vars).length > 0 && { vars }),
      ...(Object.keys(secrets).length > 0 && { secrets }),
      ...(databases.connections && { testDatabases: databases.connections }),
    })
  } catch (err) {
    // A reservation something ended while the worker was coming up takes its
    // container with it, and the runner fails on whatever it tried next. The
    // answer is what ended it, not what the runner met.
    const ended = await endedWhileStarting(db, id, userId, projectId, limits)
    const message =
      ended?.error ?? (err instanceof Error ? err.message : 'Couldn’t start the test session')
    if (!ended && hadNoRoom(err)) {
      // Nothing started, so nothing is recorded: a failed session would count
      // toward the project's quota for a start that was never the caller's fault.
      await runner.stop(sessionHandle(reserved)).catch(() => {})
      await db.releaseTestSession(id)
    } else {
      await stopTestSession({ db, runner, limits }, reserved, 'failed', { error: message })
    }
    if (ended) return { ok: false, ...ended }
    // The runner turning the start away says how itself. The workflow refused
    // (its imports reach outside it) is the caller's to fix; anything else is
    // the runner failing.
    if (err instanceof TestSessionRefusal) {
      return {
        ok: false,
        status: err.status,
        error: message,
        ...(err.retryAfterSeconds !== undefined && { retryAfterSeconds: err.retryAfterSeconds }),
      }
    }
    return { ok: false, status: err instanceof GenerateInputError ? 422 : 502, error: message }
  }

  const session = await db.activateTestSession(
    id,
    userId,
    started.processId ?? null,
    started.port ?? null,
    testSessionCutoffs(limits),
  )
  if (!session) {
    // Something ended the reservation while the worker was coming up.
    const ended = (await endedWhileStarting(db, id, userId, projectId, limits)) ?? TOO_SLOW
    await stopTestSession({ db, runner, limits }, { ...reserved, ...started }, 'failed', {
      error: ended.error,
    })
    return { ok: false, ...ended }
  }

  return { ok: true, session, reused: false }
}

/**
 * Writes off node sessions left behind by a previous run of the process that
 * runs them.
 *
 * Their process ids and ports describe a process that is gone, and in a
 * container those numbers start again from the beginning — so the reaper
 * acting on them later would signal whatever holds them now. The workers
 * themselves died with the host, or were killed as the process that ran them
 * exited; one that was killed before it could is covered by the one that
 * started it again (the self-host entry's main process). Only the records
 * need settling.
 *
 * `reservedBefore` is when this process began. A session reserved since then
 * is a start waiting on this process, not one left behind; writing it off
 * would fail that start.
 *
 * `clearLeft` ends the workers still running from a run that was killed, told
 * by their command and not by these ids, and clears what the sessions left on
 * disk, their variables and secrets included.
 */
export async function abandonStaleNodeSessions(
  db: DatabaseAdapter,
  reservedBefore?: string,
  clearLeft?: (sessionIds: string[]) => Promise<void>,
): Promise<number> {
  const abandoned = await db.markTestSessionRuntimeAbandoned(
    'node',
    'Stopped because the API restarted',
    reservedBefore,
  )
  await clearLeft?.(abandoned.map((session) => session.id))
  return abandoned.length
}

/**
 * Reaps on an interval, the way run sync does. Self-hosting runs one of
 * these; the Workers deployment reaps from its cron instead, since nothing
 * there survives between requests.
 */
export function startTestSessionReaper(deps: TestSessionDeps, intervalMs: number): () => void {
  let running = false
  const timer = setInterval(() => {
    if (running) return
    running = true
    reapTestSessions(deps)
      .catch(() => {
        // A failed tick is not worth crashing the host over; the next one
        // sees the same expired sessions.
      })
      .finally(() => {
        running = false
      })
  }, intervalMs)
  if (typeof timer.unref === 'function') timer.unref()
  return () => clearInterval(timer)
}

export type ResolveTestSessionResult =
  { ok: true; session: TestSession } | { ok: false; status: number; error: string }

/**
 * A use of a running session by its owner: one statement bumps its idle
 * clock and hands it back, held to the project, the workspace and their
 * right to edit there. Only when that wrote nothing is the session read, to
 * say why (and to stop one that has expired).
 */
export async function useTestSession(
  deps: TestSessionDeps,
  id: string,
  userId: string,
  projectId: string,
  workspaceId?: string,
): Promise<ResolveTestSessionResult> {
  const session = await deps.db.useTestSession(
    id,
    userId,
    projectId,
    testSessionCutoffs(deps.limits),
    workspaceId,
  )
  if (session) return { ok: true, session }
  return resolveTestSession(deps, id, userId, projectId, workspaceId)
}

/**
 * Loads a live session for its owner, stopping it first if it has expired —
 * a request that arrives after the cut-off is the earliest the system knows,
 * and it should not be served by a worker that is no longer accounted for.
 * With `workspaceId` (a workspace key's pin, or a workspace the request
 * names) a session elsewhere in the project is not found.
 */
export async function resolveTestSession(
  deps: TestSessionDeps,
  id: string,
  userId: string,
  projectId: string,
  workspaceId?: string,
): Promise<ResolveTestSessionResult> {
  const found = await deps.db.getOwnedTestSession(
    id,
    userId,
    projectId,
    testSessionCutoffs(deps.limits),
    workspaceId,
  )
  if (!found) return { ok: false, status: 404, error: 'Not found' }

  const { session, expiry } = found
  if (session.status === 'stopped' || session.status === 'failed') {
    return { ok: false, status: 410, error: session.error ?? 'Test session has stopped' }
  }
  if (expiry) {
    await stopTestSession(deps, session, 'stopped', { error: expiryMessage(expiry) })
    return { ok: false, status: 410, error: expiryMessage(expiry) }
  }
  if (session.status === 'starting') {
    return { ok: false, status: 409, error: 'Test session is still starting' }
  }
  return { ok: true, session }
}
