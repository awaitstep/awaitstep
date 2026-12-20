import { Hono, type Context } from 'hono'
import { NO_VERSION_MESSAGE } from '../lib/blank-source.js'
import { supportsLocalDev, splitEnvVars, TestSessionRefusal } from '@awaitstep/codegen'
import type { AppEnv } from '../types.js'
import { prepareWorkflow, isPrepareError } from '../lib/workflow-prepare.js'
import type { LocalDevHost, LocalDevOwner } from '../lib/local-dev-host.js'

const NO_SESSION = 'No active session — start local dev first'
const UNSUPPORTED = 'Provider does not support local development'

/**
 * A host in another process refuses while that process restarts: said as
 * it is, with when to try again, never as the server failing.
 */
function refused(c: Context<AppEnv>, err: unknown): Response | null {
  if (!(err instanceof TestSessionRefusal)) return null
  if (err.retryAfterSeconds !== undefined) c.header('Retry-After', String(err.retryAfterSeconds))
  return c.json({ error: err.message }, err.status as 503)
}

/** Runs a host call, answering a refusal as one; anything else is thrown on. */
async function asking<T>(c: Context<AppEnv>, call: () => Promise<T>): Promise<T | Response> {
  try {
    return await call()
  } catch (err) {
    const answer = refused(c, err)
    if (answer) return answer
    throw err
  }
}

/** The local-dev routes, asking `host` for the one session this host runs. */
export function localDevRoutes(host: LocalDevHost) {
  const localDev = new Hono<AppEnv>()

  // ── Start ──────────────────────────────────────────────

  localDev.post('/:workflowId/local-dev/start', async (c) => {
    const workflow = c.get('workflow')
    if (!workflow) return c.json({ error: 'Not found' }, 404)
    if (!workflow.currentVersionId) return c.json({ error: NO_VERSION_MESSAGE }, 400)

    const prepared = await prepareWorkflow({
      db: c.get('db'),
      workflow,
      organizationId: c.get('organizationId'),
      projectId: c.get('projectId'),
      nodeRegistry: c.get('nodeRegistry'),
      // A local run goes on with a required field empty; only Deploy refuses.
      emptyRequiredFields: 'allow',
    })

    if (isPrepareError(prepared)) {
      return c.json({ error: prepared.error, details: prepared.details }, prepared.status as 400)
    }

    if (!supportsLocalDev(prepared.adapter)) return c.json({ error: UNSUPPORTED }, 501)

    const body = await c.req.json<{ mode?: unknown } | null>().catch(() => null)
    const mode = body?.mode === 'ide' ? 'ide' : 'canvas'
    const { vars, secrets } = prepared.envVars
      ? splitEnvVars(prepared.envVars, {
          exclude: (name) => prepared.adapter.isInternalEnvVar?.(name) ?? false,
        })
      : { vars: {}, secrets: {} }

    const started = await asking(c, () =>
      host.start({
        workflowId: workflow.id,
        organizationId: c.get('organizationId'),
        provider: prepared.adapter.name,
        mode,
        bundle: prepared.bundle,
        options: {
          workflowId: workflow.id,
          workflowName: workflow.name,
          kind: prepared.ir.kind === 'script' ? 'script' : 'workflow',
          ir: prepared.ir,
          dependencies: prepared.dependencies,
          ...(Object.keys(vars).length > 0 && { vars }),
          ...(Object.keys(secrets).length > 0 && { secrets }),
        },
      }),
    )
    if (started instanceof Response) return started
    if (!started.ok) {
      if (started.reason === 'busy') {
        return c.json(
          { error: 'Another local dev session is running. Stop it before starting this one.' },
          409,
        )
      }
      if (started.reason === 'unsupported') return c.json({ error: UNSUPPORTED }, 501)
      return c.json({ error: started.message }, started.invalidInput ? 422 : 500)
    }
    const { session } = started
    return c.json({
      status: 'running',
      port: session.port,
      url: session.url,
      pid: session.pid,
      mode,
      warnings: session.warnings,
    })
  })

  // ── Session ────────────────────────────────────────────

  localDev.get('/:workflowId/local-dev', async (c) => {
    const owner = ownerOf(c.get('workflow'), c.get('organizationId'))
    if (!owner) return c.json({ error: 'Not found' }, 404)
    const session = await asking(c, () => host.current(owner))
    if (session instanceof Response) return session
    if (!session) return c.json({ error: 'No active session' }, 404)
    return c.json({
      status: 'running',
      mode: session.mode,
      port: session.port,
      url: session.url,
      pid: session.pid,
      startedAt: session.startedAt,
      warnings: session.warnings,
    })
  })

  // ── Stop ───────────────────────────────────────────────

  localDev.post('/:workflowId/local-dev/stop', async (c) => {
    const owner = ownerOf(c.get('workflow'), c.get('organizationId'))
    if (!owner) return c.json({ error: 'Not found' }, 404)
    const stopped = await asking(c, () => host.stop(owner))
    if (stopped instanceof Response) return stopped
    if (!stopped) return c.json({ error: NO_SESSION }, 400)
    return c.json({ status: 'stopped' })
  })

  // ── Trigger ────────────────────────────────────────────

  localDev.post('/:workflowId/local-dev/trigger', async (c) => {
    const owner = ownerOf(c.get('workflow'), c.get('organizationId'))
    if (!owner) return c.json({ error: 'Not found' }, 404)
    try {
      const body = await c.req.json().catch(() => ({}))
      const result = await host.trigger(owner, body)
      if (!result) return c.json({ error: NO_SESSION }, 400)
      return c.json(result.data, result.status as 200)
    } catch (err) {
      return (
        refused(c, err) ??
        c.json(
          { error: err instanceof Error ? err.message : 'Failed to trigger local workflow' },
          502,
        )
      )
    }
  })

  // ── Instance status ────────────────────────────────────

  localDev.get('/:workflowId/local-dev/instance/:instanceId', async (c) => {
    const owner = ownerOf(c.get('workflow'), c.get('organizationId'))
    if (!owner) return c.json({ error: 'Not found' }, 404)
    try {
      const result = await host.instance(owner, c.req.param('instanceId'))
      if (!result) return c.json({ error: NO_SESSION }, 400)
      return c.json(result.data, result.status as 200)
    } catch (err) {
      return (
        refused(c, err) ??
        c.json({ error: err instanceof Error ? err.message : 'Failed to get instance status' }, 502)
      )
    }
  })

  // ── Logs ───────────────────────────────────────────────

  localDev.get('/:workflowId/local-dev/logs', async (c) => {
    const owner = ownerOf(c.get('workflow'), c.get('organizationId'))
    if (!owner) return c.json({ error: 'Not found' }, 404)
    const since = Number(c.req.query('since') ?? '0')
    const logs = await asking(c, () => host.logs(owner, since || undefined))
    if (logs instanceof Response) return logs
    if (!logs) return c.json({ error: NO_SESSION }, 400)
    return c.json(logs)
  })

  return localDev
}

function ownerOf(
  workflow: { id: string } | undefined,
  organizationId: string,
): LocalDevOwner | null {
  return workflow ? { workflowId: workflow.id, organizationId } : null
}
