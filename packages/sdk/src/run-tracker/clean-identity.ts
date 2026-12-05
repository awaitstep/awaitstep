import {
  CLOCK_AHEAD_MS,
  DEPLOY_CHARS,
  isSafeText,
  RUN_ID_CHARS,
  TENANT_CHARS,
  WORKFLOW_CHARS,
  whole,
  type RunIdentity,
} from './wire.js'

const part = (v: unknown, max: number): v is string =>
  typeof v === 'string' && v.length > 0 && v.length <= max && isSafeText(v)

/**
 * Which run a batch says it is of, as the tracker takes it, or null for one it does not take. The app refuses
 * a delivery whose names are not of the kept lengths, for as long as the tracker lives, so a batch that would
 * make one is not kept. A creation time well ahead of the clock is no creation time: taken, it would put the
 * run out of reach of every real word after it.
 *
 * This checks the shape of what was said, not who said it. Whoever hosts the tracker names it by the tenant,
 * workflow and run it knows from its own side (`trackerName`) and passes those here; it never takes them from
 * the caller.
 */
export function cleanIdentity(given: RunIdentity, now: number): Required<RunIdentity> | null {
  const g = given as RunIdentity & Record<string, unknown>
  if (!g || typeof g !== 'object') return null
  const { workflow, runId, tenant, deploy } = g
  if (!part(workflow, WORKFLOW_CHARS) || !part(runId, RUN_ID_CHARS)) return null
  // No tenant and an empty one would name the same tracker.
  if (tenant !== undefined && !part(tenant, TENANT_CHARS)) return null
  if (deploy !== undefined && !part(deploy, DEPLOY_CHARS)) return null
  const createdAt = whole(g.createdAt) ?? 0
  if (createdAt > now + CLOCK_AHEAD_MS) return null
  return {
    workflow,
    runId,
    tenant: tenant as string,
    deploy: deploy as string,
    createdAt,
    codeAt: whole(g.codeAt, now) ?? 0,
  }
}
