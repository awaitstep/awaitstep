import type { ItemRunRow } from '@awaitstep/ir'
import { timeAgo } from '../../../lib/time'
import { cn } from '../../../lib/utils'
import { RESULT_DOT_CLASS, RESULT_LABEL, tookLabel } from '../../runs/run-format'
import { ShellLink } from '../../ui/shell-link'
import { OverviewCard } from '../../workspaces/parts/overview-card'
import { Play } from 'lucide-react'
import { CardEmpty } from './card-empty'
import { runResult } from '../../../data/dashboard/api/runs'
import { runDurationMs } from '../run-result'

interface RecentRunsCardProps {
  runs: ItemRunRow[]
  /** Never deployed: the empty state says what comes first (24f). */
  neverDeployed?: boolean
  /** The Runs tab. */
  runsHref: string
  runHref: (runId: string) => string
}

/** Recent runs (`WorkflowDetail`): the latest few, each opening its run; All runs → the Runs tab. */
export function RecentRunsCard({ runs, neverDeployed, runsHref, runHref }: RecentRunsCardProps) {
  const action = (
    <ShellLink href={runsHref} className="text-xs font-medium text-status-success">
      All runs
    </ShellLink>
  )

  return (
    <OverviewCard
      title="Recent runs"
      caption={runs.length === 0 ? 'None yet' : undefined}
      action={runs.length > 0 ? action : undefined}
    >
      {runs.length === 0 ? (
        <CardEmpty
          icon={<Play />}
          title="No runs yet"
          body={neverDeployed ? 'Deploy it, then trigger a run.' : 'Trigger it to see runs here.'}
        />
      ) : (
        <ul className="divide-y divide-border">
          {runs.map((run) => {
            const result = runResult(run.status)
            return (
              <li key={run.id}>
                <ShellLink
                  href={runHref(run.id)}
                  className="flex items-center gap-3 px-5 py-2.5 text-sm transition-colors hover:bg-muted/30"
                >
                  <span
                    aria-hidden="true"
                    className={cn('size-2 shrink-0 rounded-full', RESULT_DOT_CLASS[result])}
                  />
                  <span className="flex-1 text-foreground">{RESULT_LABEL[result]}</span>
                  <span className="w-12 text-right text-xs tabular-nums text-muted-foreground">
                    {tookLabel(runDurationMs(run))}
                  </span>
                  <span className="w-fit text-right text-xs text-muted-foreground">
                    {timeAgo(run.createdAt)}
                  </span>
                </ShellLink>
              </li>
            )
          })}
        </ul>
      )}
    </OverviewCard>
  )
}
