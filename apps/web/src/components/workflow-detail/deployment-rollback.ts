import type { ItemDeploymentRow } from '@awaitstep/ir'
import { deployBlockedReason } from './parts/deploy-link'

export interface RollBack {
  href: string
  /** `redeploy` for a taken-down row (nothing is live there to replace), else `rollback`. */
  kind: 'rollback' | 'redeploy'
  /** "Redeploy" or "Roll back", for the row. */
  label: string
  /** Why it can't go out now (a lock); the button shows disabled with it. */
  blockedReason?: string
}

/**
 * Whether a deployment can go out again, to the same account (the history
 * row's Roll back and the details drawer's). Only a version that went out and
 * still exists can, and only to an account the project still deploys to.
 * `href` is left out for someone who can't deploy: no Roll back.
 */
export function rollBackFor(
  d: ItemDeploymentRow,
  href: ((versionId: string, connectionId?: string) => string) | undefined,
): RollBack | null {
  if (
    !href ||
    d.live ||
    !wentOut(d.status) ||
    !d.versionId ||
    !d.connectionId ||
    !d.offered ||
    d.version === null
  ) {
    return null
  }
  const kind = d.status === 'taken_down' ? 'redeploy' : 'rollback'
  return {
    href: href(d.versionId, d.connectionId),
    kind,
    label: kind === 'redeploy' ? 'Redeploy' : 'Roll back',
    blockedReason: deployBlockedReason(d.locked, d.accountLocked),
  }
}

export type DeploymentState =
  'live' | 'failed' | 'taken_down' | 'replaced' | 'deploying' | 'cancelling' | 'cancelled'

/** A row of a deploy still running: preparing, uploading, or stopping after a cancel. */
export function isRunning(status: string): boolean {
  return status === 'deploying' || status === 'uploading' || status === 'cancelling'
}

/** A deploy that reached its account: never one still running, failed or cancelled. */
function wentOut(status: string): boolean {
  return status === 'success' || status === 'taken_down'
}

/**
 * Live, Failed, Taken down, Replaced (a later deploy took its place on that
 * account), Deploying (uploading too), Cancelling or Cancelled.
 */
export function deploymentState(d: Pick<ItemDeploymentRow, 'live' | 'status'>): DeploymentState {
  if (d.live) return 'live'
  if (d.status === 'failed') return 'failed'
  if (d.status === 'taken_down') return 'taken_down'
  if (d.status === 'cancelling') return 'cancelling'
  if (d.status === 'cancelled') return 'cancelled'
  if (isRunning(d.status)) return 'deploying'
  return 'replaced'
}

/** A running deploy that can still be cancelled: one that hasn't started uploading. */
export function cancellable(d: Pick<ItemDeploymentRow, 'status'>): boolean {
  return d.status === 'deploying'
}
