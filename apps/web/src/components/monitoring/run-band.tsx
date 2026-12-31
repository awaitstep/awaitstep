import { useState, type ReactNode } from 'react'
import { format, isToday } from 'date-fns'
import type { RunPageRun } from '@awaitstep/ir'
import {
  isGoingRunStatus,
  isLostRunStatus,
  isPausedRunStatus,
  isTerminalRunStatus,
} from '../../lib/run-steps'
import { formatDurationMs } from '../../lib/time'
import { cn } from '../../lib/utils'
import { useElapsedSeconds } from '../../hooks/use-elapsed-seconds'
import { RunPayloadDialog } from './run-payload-dialog'

const LABEL = 'text-xs text-muted-foreground'
const COLUMN = 'flex min-w-0 flex-col gap-0.5 px-3 py-2 max-md:shrink-0 md:gap-1 md:px-4 md:py-3.5'

const TRIGGER_NAME: Record<string, string> = {
  dashboard: 'Dashboard',
  api: 'Access key',
  schedule: 'Schedule',
  workflow: 'Another workflow',
  direct: 'Outside AwaitStep',
}

interface RunBandProps {
  workflowId: string
  run: RunPageRun
  /** Where it is or where it stopped, from its steps (a call: what it answered). */
  whereabouts: string
  /** Queued and nothing of it ran yet: the time is the wait for its start. */
  notStarted?: boolean
  /** A function's run is a call: its body shows on the page, not behind a link. */
  call?: boolean
}

/** The facts across the run page (26a): how long, when, what ran where, how it started. */
export function RunBand({
  workflowId,
  run,
  whereabouts,
  notStarted = false,
  call = false,
}: RunBandProps) {
  const { account } = run
  const [payloadOpen, setPayloadOpen] = useState(false)
  const failed = run.status === 'errored'
  const payloadLink = run.hasParams && !call

  function handleShowPayload() {
    setPayloadOpen(true)
  }

  return (
    <section
      aria-label="Run facts"
      // On a phone the row scrolls sideways, sized so the next column shows at the edge.
      // Positioned, so its hidden words scroll with it instead of widening the page.
      className="relative flex divide-x divide-border overflow-x-auto rounded border border-border bg-card scrollbar-none"
    >
      <div className={cn(COLUMN, 'basis-[150px] grow-[1.2] md:basis-[220px]')}>
        <span className={LABEL}>{notStarted ? 'Queued for' : durationLabel(run.status)}</span>
        <span
          className={cn(
            'font-mono text-sm font-semibold tabular-nums md:text-lg',
            failed ? 'text-status-error' : 'text-foreground',
          )}
        >
          <RunDuration run={run} call={call} />
        </span>
        <span className="truncate text-xs text-muted-foreground">{whereabouts}</span>
      </div>
      <Column label={notStarted ? 'Queued at' : 'Started'} sub={startedDay(run.createdAt)}>
        <span className="font-mono tabular-nums">
          {format(new Date(run.createdAt), 'HH:mm:ss')}
        </span>
      </Column>
      <Column
        label="Version"
        sub={
          account ? (
            <span className="flex min-w-0 gap-2">
              <span className="min-w-0 truncate">{account.name}</span>
              {account.suffix && (
                <span className="shrink-0">
                  <span className="sr-only">, account </span>…{account.suffix}
                </span>
              )}
            </span>
          ) : (
            '—'
          )
        }
      >
        {run.versionNumber != null ? `v${run.versionNumber}` : '—'}
      </Column>
      <div className={cn(COLUMN, 'basis-[144px] grow md:basis-[200px]')}>
        <span className={LABEL}>Triggered by</span>
        <span className="text-sm text-foreground">
          {(run.trigger && TRIGGER_NAME[run.trigger]) ?? 'Not recorded'}
        </span>
        {payloadLink && (
          <button
            type="button"
            onClick={handleShowPayload}
            className="self-start whitespace-nowrap text-xs font-medium text-primary-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            See the payload
          </button>
        )}
      </div>
      {payloadLink && (
        <RunPayloadDialog
          workflowId={workflowId}
          runId={run.id}
          open={payloadOpen}
          onOpenChange={setPayloadOpen}
        />
      )}
    </section>
  )
}

function Column({ label, sub, children }: { label: string; sub: ReactNode; children: ReactNode }) {
  return (
    <div className={cn(COLUMN, 'basis-[136px] grow md:basis-[180px]')}>
      <span className={LABEL}>{label}</span>
      <span className="text-sm text-foreground">{children}</span>
      <span className="truncate text-xs text-muted-foreground">{sub}</span>
    </div>
  )
}

/** What the duration is of: a run that stopped reporting is neither running nor known to have ended. */
function durationLabel(status: string): string {
  if (isTerminalRunStatus(status) || isPausedRunStatus(status)) return 'Ran for'
  return isLostRunStatus(status) ? 'Heard from for' : 'Running for'
}

/** Live while it runs (a second's tick), else from its start to its last update */
function RunDuration({ run, call }: { run: RunPageRun; call: boolean }) {
  const startMs = new Date(run.createdAt).getTime()
  const live = isGoingRunStatus(run.status)
  const elapsed = useElapsedSeconds(live ? startMs : null)
  // A call is recorded once, when it is over: with no time of its own there is none to work out.
  if (call && elapsed === null && run.durationMs == null) return <>—</>
  const ms =
    elapsed !== null
      ? elapsed * 1000
      : (run.durationMs ?? new Date(run.updatedAt).getTime() - startMs)
  return <>{formatDurationMs(ms)}</>
}

function startedDay(at: string): string {
  const day = new Date(at)
  return isToday(day) ? `Today, ${format(day, 'd MMM')}` : format(day, 'EEE, d MMM yyyy')
}
