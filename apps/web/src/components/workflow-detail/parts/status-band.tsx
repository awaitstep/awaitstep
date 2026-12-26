import { timeAgo } from '../../../lib/time'
import { tookLabel } from '../../runs/run-format'
import { cn } from '../../../lib/utils'
import { runEndpoint } from '../../../lib/workflows/run-endpoint'
import { CopyCommand } from '../../ui/copy-command'
import { DROPPED, NOT_CALLABLE } from '../function-call'
import { HourBars } from '../../workspaces/parts/hour-bars'
import type { ItemLiveBand, ItemOverview } from '@awaitstep/ir'
import { LibraryUpdates } from './library-updates'

interface StatusBandProps {
  /** The workflow or function: the API runs it at `/api/run/<id>`. */
  workflowId: string
  /** Live only on accounts the project no longer uses: its curl would only be refused. */
  dropped?: boolean
  /** A live function the API can't call (no URL it will call): its curl would only be refused. */
  notCallable?: boolean
  /** What is live on each account, newest first; empty while nothing is. */
  live: ItemLiveBand[]
  /** The newest saved version, for the not-deployed line. */
  latest: ItemOverview['latest']
  /** Runs in the last 24 hours, by result and hour by hour. */
  runs24h: ItemOverview['runs24h']
  ranEver: boolean
  /** How long the day's runs that finished well took, in ms. */
  took: ItemOverview['took']
  /** Library items an account runs behind their latest published version. */
  libraryUpdates: ItemOverview['libraryUpdates']
  /** Where Redeploy goes for an account; absent for someone who can't deploy. */
  redeployHref?: (accountId: string) => string | undefined
}

const LABEL = 'text-xs font-medium text-muted-foreground'
const COLUMN = 'flex min-w-0 flex-col gap-2 px-5 py-4'

/**
 * The band across a workflow's or function's Overview (`WorkflowDetail`,
 * 24a/24f): what is live, how long the day's runs took, the day's runs hour
 * by hour, and the address the API runs it at. Both kinds read the same.
 */
export function StatusBand({
  workflowId,
  dropped,
  notCallable,
  live,
  latest,
  runs24h,
  ranEver,
  took,
  libraryUpdates,
  redeployHref,
}: StatusBandProps) {
  const urlOff = notCallable ? NOT_CALLABLE : null
  const offReason = dropped ? DROPPED : urlOff
  return (
    <section
      aria-label="Status"
      className="flex flex-col overflow-hidden rounded border border-border bg-card"
    >
      <div className="flex flex-wrap divide-border md:flex-nowrap md:divide-x">
        <div className={cn(COLUMN, 'basis-[260px] grow-[1.3]')}>
          <LiveColumn live={live} latest={latest} />
        </div>
        <div className={cn(COLUMN, 'basis-[240px] grow')}>
          <span className={LABEL}>Run time, 24h</span>
          <TookColumn took={took} />
        </div>
        <div className={cn(COLUMN, 'basis-[240px] grow')}>
          <RunsColumn runs24h={runs24h} ranEver={ranEver} />
        </div>
      </div>
      {live.length > 0 && (
        <div className="flex flex-col gap-2 border-t border-border px-5 py-4">
          <span className={LABEL}>Run URL</span>
          {offReason ? (
            <span className="text-xs text-muted-foreground">{offReason}</span>
          ) : (
            <CopyCommand command={runEndpoint(workflowId)} label="run URL" full />
          )}
        </div>
      )}
      <LibraryUpdates updates={libraryUpdates} {...(redeployHref && { redeployHref })} />
    </section>
  )
}

function LiveColumn({ live, latest }: Pick<StatusBandProps, 'live' | 'latest'>) {
  if (live.length > 1) return <LiveAccounts live={live} />
  const only = live[0]
  if (!only) {
    return (
      <>
        <span className="flex items-center gap-2">
          <span aria-hidden="true" className="size-2 rounded-full bg-muted-foreground/60" />
          <span className="text-sm font-semibold text-foreground">Not deployed</span>
        </span>
        <span className="text-xs text-muted-foreground">
          {latest ? `v${latest.version} saved ${timeAgo(latest.at)}` : 'Nothing saved yet'}
        </span>
      </>
    )
  }
  const where = `on ${only.account}, ${timeAgo(only.at)}`
  return (
    <>
      <span className="flex items-center gap-2">
        <span aria-hidden="true" className="size-2 rounded-full bg-status-success" />
        <span className="text-sm font-semibold text-foreground">
          {only.version !== null ? `Live · v${only.version}` : 'Live'}
        </span>
      </span>
      <span className="text-xs text-muted-foreground">{where}</span>
    </>
  )
}

/** Live on several accounts: each one's version, newest first. */
function LiveAccounts({ live }: { live: ItemLiveBand[] }) {
  return (
    <>
      <span className="flex items-center gap-2">
        <span aria-hidden="true" className="size-2 rounded-full bg-status-success" />
        <span className="text-sm font-semibold text-foreground">
          Live on {live.length} accounts
        </span>
      </span>
      <ul className="flex flex-col gap-1">
        {live.map((l) => (
          <li key={l.accountId} className="flex min-w-0 items-baseline gap-1.5 text-xs">
            <span className="truncate text-foreground">{l.account}</span>
            <span className="font-mono text-muted-foreground">
              {l.version !== null ? `v${l.version}` : ''}
            </span>
            <span className="text-muted-foreground">{timeAgo(l.at)}</span>
          </li>
        ))}
      </ul>
    </>
  )
}

/** The median and the slowest 5% of the day's runs that finished well; dashes with none. */
function TookColumn({ took }: Pick<StatusBandProps, 'took'>) {
  return (
    <span className="flex flex-wrap gap-x-6 gap-y-1">
      <TookFigure ms={took.p50Ms} label="Typical" />
      <TookFigure ms={took.p95Ms} label="Slowest 5%" />
    </span>
  )
}

function TookFigure({ ms, label }: { ms: number | null; label: string }) {
  return (
    <span className="flex items-baseline gap-1.5">
      <span className="text-sm font-semibold tabular-nums text-foreground">{tookLabel(ms)}</span>
      <span className="text-xs text-muted-foreground">{label}</span>
    </span>
  )
}

function RunsColumn({ runs24h, ranEver }: Pick<StatusBandProps, 'runs24h' | 'ranEver'>) {
  const none = runs24h.all === 0
  const line = runsLine(runs24h, ranEver)
  return (
    <>
      <span className="flex items-baseline justify-between gap-3">
        <span className={LABEL}>Runs, 24h</span>
        <span className="flex items-baseline gap-2">
          <span className="text-sm font-semibold tabular-nums text-foreground">
            {none ? '—' : runs24h.all}
          </span>
          <span
            className={cn(
              'text-xs',
              !none && runs24h.failed > 0 ? 'text-status-error' : 'text-muted-foreground',
            )}
          >
            {line}
          </span>
        </span>
      </span>
      <HourBars
        hours={runs24h.byHour}
        label={none ? line : 'Runs over the last 24 hours'}
        className="h-[26px]"
      />
    </>
  )
}

/** "3 failed", "None failed", or with none today, whether it ever ran. */
function runsLine(runs: { all: number; failed: number }, ranEver: boolean): string {
  if (runs.all === 0) return ranEver ? 'None in 24h' : 'No runs yet'
  return failedLine(runs.failed)
}

function failedLine(failed: number): string {
  return failed === 0 ? '0 failed' : `${failed} failed`
}
