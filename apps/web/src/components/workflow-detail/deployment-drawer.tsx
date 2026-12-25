import type { ReactNode } from 'react'
import { useQuery } from '@tanstack/react-query'
import { format } from 'date-fns'
import type { ItemDeploymentRow } from '@awaitstep/ir'
import { useQueries } from '../../contexts/api-client-context'
import { Badge } from '../ui/badge'
import { Button } from '../ui/button'
import { Bone } from '../ui/skeletons'
import { SidePanel } from '../ui/side-panel'
import { CopyValueButton } from '../ui/copy-value-button'
import { DeployLink } from './parts/deploy-link'
import type { DeploymentState, RollBack } from './deployment-rollback'
import { FailureLine } from './failure-line'

interface DeploymentDrawerProps {
  workflowId: string
  open: boolean
  /** The row it shows; kept while it closes, so it doesn't empty mid-slide. */
  deployment: ItemDeploymentRow | null
  state: DeploymentState | null
  /** Roll back to this, when the row could; null hides it. */
  rollBack: RollBack | null
  onClose: () => void
}

const STATE_BADGE: Record<
  DeploymentState,
  { label: string; variant: 'success' | 'error' | 'neutral' | 'warning' }
> = {
  live: { label: 'Live', variant: 'success' },
  failed: { label: 'Failed', variant: 'error' },
  taken_down: { label: 'Taken down', variant: 'neutral' },
  replaced: { label: 'Replaced', variant: 'neutral' },
  deploying: { label: 'Deploying', variant: 'warning' },
  cancelling: { label: 'Cancelling', variant: 'warning' },
  cancelled: { label: 'Cancelled', variant: 'neutral' },
}

// A row that never went out says when it was started, not "Deployed".
const NOT_DEPLOYED: ReadonlySet<DeploymentState> = new Set(['deploying', 'cancelling', 'cancelled'])

const ROLL_BACK_LABEL = { rollback: 'Roll back to this', redeploy: 'Redeploy this' } as const

/**
 * One deploy's details (24h): where it runs, its worker, the version,
 * when and by whom, its IDs, and why it failed; Roll back to this.
 */
export function DeploymentDrawer({
  workflowId,
  open,
  deployment: d,
  state,
  rollBack,
  onClose,
}: DeploymentDrawerProps) {
  function handleOpenChange(open: boolean) {
    if (!open) onClose()
  }

  const version = d != null && d.version !== null ? `v${d.version}` : 'A deleted version'
  const account = d?.account ?? 'a removed account'
  const badge = state ? STATE_BADGE[state] : null
  const title = d ? `${version} on ${account}` : ''
  const description = badge ? <Badge variant={badge.variant}>{badge.label}</Badge> : null
  const actions = rollBack ? (
    <DeployLink
      href={rollBack.href}
      label={ROLL_BACK_LABEL[rollBack.kind]}
      blockedReason={rollBack.blockedReason}
    />
  ) : (
    <Button type="button" variant="outline" size="sm" onClick={onClose}>
      Close
    </Button>
  )

  return (
    <SidePanel
      open={open && d !== null}
      onOpenChange={handleOpenChange}
      size="md"
      title={title}
      description={description}
      actions={actions}
    >
      {d && state && (
        <DeploymentDetails
          workflowId={workflowId}
          deployment={d}
          state={state}
          version={version}
          account={account}
        />
      )}
    </SidePanel>
  )
}

interface DeploymentDetailsProps {
  workflowId: string
  deployment: ItemDeploymentRow
  state: DeploymentState
  version: string
  account: string
}

/** What only the open row shows (its worker, why it failed, who cancelled it) is read here. */
function DeploymentDetails({
  workflowId,
  deployment: d,
  state,
  version,
  account,
}: DeploymentDetailsProps) {
  const queries = useQueries()
  const query = useQuery(queries.itemPage.deployment(workflowId, d))
  const detail = query.data
  const started = NOT_DEPLOYED.has(state)
  const whenAt = started ? detail?.startedAt : null

  return (
    <div className="flex flex-col gap-4">
      <FailureLine error={query.error} general="Couldn’t load the rest of its details." />
      {d.status === 'failed' && detail?.error && (
        <pre className="m-0 whitespace-pre-wrap break-words rounded-lg border border-status-error/30 bg-background px-3 py-2.5 font-mono text-sm leading-relaxed text-status-error">
          {detail.error}
        </pre>
      )}
      <DetailCard>
        <Detail label="Where it runs">{account}</Detail>
        {query.isPending && (
          <Detail label="Worker">
            <Bone className="h-4 w-40" />
          </Detail>
        )}
        {detail?.serviceName && (
          <Detail label="Worker" copy={detail.serviceName} mono>
            {detail.serviceName}
          </Detail>
        )}
      </DetailCard>
      <DetailCard>
        <Detail label="Version">{version}</Detail>
        <Detail label={started ? 'Started' : 'Deployed'}>
          {started && query.isPending ? (
            <Bone className="h-4 w-40" />
          ) : (
            `${format(new Date(whenAt ?? d.createdAt), 'd MMM yyyy, HH:mm')}${d.createdByName ? ` by ${d.createdByName}` : ''}`
          )}
        </Detail>
        {d.status === 'cancelled' && (
          <Detail label="Cancelled">
            {format(new Date(d.createdAt), 'd MMM yyyy, HH:mm')}
            {detail?.cancelledByName ? ` by ${detail.cancelledByName}` : ''}
          </Detail>
        )}
        {d.versionId && (
          <Detail label="Version ID" copy={d.versionId} mono>
            {d.versionId}
          </Detail>
        )}
        <Detail label="Deployment ID" copy={d.id} mono>
          {d.id}
        </Detail>
      </DetailCard>
    </div>
  )
}

function DetailCard({ children }: { children: ReactNode }) {
  return (
    <dl className="m-0 flex flex-col gap-3.5 rounded border border-border bg-background/40 px-4 py-3.5">
      {children}
    </dl>
  )
}

function Detail({
  label,
  copy,
  mono,
  children,
}: {
  label: string
  /** The value Copy puts on the clipboard; no Copy without it. */
  copy?: string
  mono?: boolean
  children: ReactNode
}) {
  return (
    <div className="flex flex-col gap-1">
      <dt className="text-xs font-medium text-muted-foreground">{label}</dt>
      <dd className="m-0 flex min-w-0 items-center gap-2">
        <span
          className={
            mono
              ? 'min-w-0 flex-1 break-all font-mono text-xs text-foreground'
              : 'min-w-0 flex-1 break-all text-xs text-foreground'
          }
        >
          {children}
        </span>
        {copy && <CopyValueButton value={copy} label={label} />}
      </dd>
    </div>
  )
}
