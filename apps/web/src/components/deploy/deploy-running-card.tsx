import type { ReactNode } from 'react'
import { Rocket } from 'lucide-react'
import type { ItemDeployInFlight } from '@awaitstep/ir'
import { timeAgo } from '../../lib/time'
import { Button, buttonVariants } from '../ui/button'
import { RouterShellLink } from '../navigation/router-shell-link'
import { OverviewCard } from '../workspaces/parts/overview-card'

interface DeployRunningCardProps {
  /** The deploy running elsewhere: version, account, who started it, when. */
  running: ItemDeployInFlight
  /** The version this tab was about to send, for the disabled button's label. */
  version: number | undefined
  /** A function publishes; a workflow deploys. */
  verb: 'Deploy' | 'Publish'
  /** The Deployments tab, where the running deploy is cancelled. */
  deploymentsHref: string
}

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <span className="flex items-baseline gap-2.5 text-sm">
      <span className="w-[84px] shrink-0 text-muted-foreground">{label}</span>
      <span className="min-w-0 flex-1 break-all text-foreground">{children}</span>
    </span>
  )
}

/**
 * A deploy already running on the workflow (started in another tab or by
 * someone else): what it is and how to wait for or stop it, in place of the
 * summary and its Deploy button.
 */
export function DeployRunningCard({
  running,
  version,
  verb,
  deploymentsHref,
}: DeployRunningCardProps) {
  const label = version !== undefined ? `${verb} v${version}` : verb
  const startedBy = running.startedByName ?? 'Someone'
  const when = running.startedAt ? timeAgo(running.startedAt) : 'just now'

  return (
    <OverviewCard title="A deploy is running" caption="One deploy of a workflow at a time">
      <div className="flex flex-col gap-3 px-5 py-4">
        <Row label="Version">
          {running.version !== null ? `v${running.version}` : 'This version'}
        </Row>
        <Row label="Account">{running.accountName ?? '—'}</Row>
        <Row label="Started by">
          {startedBy} · {when}
        </Row>
      </div>
      <div className="flex flex-col gap-2.5 border-t border-border bg-muted/20 px-5 py-4">
        <Button type="button" size="lg" disabled>
          <Rocket aria-hidden="true" />
          {label}
        </Button>
        <RouterShellLink
          href={deploymentsHref}
          className={buttonVariants({ variant: 'outline', className: 'w-full' })}
        >
          View deployments
        </RouterShellLink>
        <span className="text-center text-xs text-muted-foreground">
          Wait for it to finish, or cancel it on the Deployments tab.
        </span>
      </div>
    </OverviewCard>
  )
}
