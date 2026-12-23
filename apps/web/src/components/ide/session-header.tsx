import { useMemo, type ReactNode } from 'react'
import { CalendarClock, Loader2, Play, Square } from 'lucide-react'
import type { TestSessionState } from '../../hooks/use-test-session'
import { useElapsedSeconds } from '../../hooks/use-elapsed-seconds'
import { useTestSessionSchedules } from '../../hooks/use-test-session-schedules'
import {
  formatClock,
  runAction,
  sessionSummary,
  startPhase,
  startPhaseLabel,
} from '../../lib/ide/session-log'
import { cn } from '../../lib/utils'
import { Button } from '../ui/button'

const DOT: Record<string, string> = {
  running: 'bg-status-success',
  starting: 'bg-status-warning',
  failed: 'bg-status-error',
}

interface SessionHeaderProps {
  state: TestSessionState
  /** Names the panel, where nothing around it does. */
  title?: string
  /** Last in the line: the panel's own close button. */
  trailing?: ReactNode
}

/**
 * Start, Stop or Cancel, and the one line saying where the session is and
 * which code it runs. While it starts, the steps the browser can actually see
 * and how long they have taken — no percentages, nothing invented.
 */
export function SessionHeader({ state, title, trailing }: SessionHeaderProps) {
  const { session, starting, stopping, stale, streamError, startRequestedAt } = state
  const action = runAction(session, { starting, stopping })
  const phase = startPhase(session, { starting })
  // One value per start, not one per render: a new number every render would
  // restart the ticking timer each time. A client clock behind the server's
  // reads as zero seconds, never negative.
  const since = useMemo(
    () => (phase ? (startRequestedAt ?? parseTime(session?.createdAt)) : null),
    [phase, startRequestedAt, session?.createdAt],
  )
  const elapsed = useElapsedSeconds(since)
  const schedules = useTestSessionSchedules(session)

  function handleAction() {
    if (action.kind === 'start') void state.start()
    if (action.kind === 'stop' || action.kind === 'cancel') void state.stop()
  }

  function handleSchedule() {
    void schedules.toggle()
  }

  const summary = phase
    ? startPhaseLabel(phase, session?.runtime ?? null)
    : sessionSummary(session, { stale: stale.version, streamError })
  const warn = !phase && Boolean(streamError || stale.version)
  const scope = state.viewingOlder
    ? 'Sessions run the latest version, not the one you’re viewing. Nothing is deployed.'
    : session?.status === 'running'
      ? `Runs your saved files as of ${formatClock(session.createdAt)}. Nothing is deployed.`
      : 'Runs your saved files, not unsaved edits. Nothing is deployed.'

  return (
    <div className="flex min-h-11 shrink-0 flex-wrap items-center gap-x-3 gap-y-1 border-b border-border px-3 py-1.5">
      {title && <span className="text-xs font-semibold text-foreground">{title}</span>}
      <span
        className={cn(
          'flex shrink-0 items-center gap-1.5 text-xs',
          warn ? 'text-status-warning' : 'text-foreground',
        )}
      >
        <span
          aria-hidden="true"
          className={cn(
            'h-1.5 w-1.5 rounded-full',
            phase
              ? 'animate-pulse bg-status-warning'
              : (DOT[session?.status ?? ''] ?? 'bg-muted-foreground'),
          )}
        />
        {/* The live region holds the state alone: a ticking number inside it is announced every second. */}
        <span role="status">{summary}</span>
        {elapsed !== null && (
          <span aria-hidden="true" className="tabular-nums text-muted-foreground">
            {elapsed}s
          </span>
        )}
      </span>
      <span title={scope} className="min-w-0 truncate text-2xs text-muted-foreground">
        {scope}
      </span>
      <div className="ml-auto flex shrink-0 items-center gap-2">
        {schedules.control?.next && (
          <span className="text-xs tabular-nums text-muted-foreground">
            {schedules.control.next}
          </span>
        )}
        {schedules.control && (
          <Button
            size="sm"
            variant="outline"
            className="h-7 text-xs"
            disabled={schedules.busy}
            onClick={handleSchedule}
            aria-pressed={schedules.control.running}
          >
            {schedules.busy ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : schedules.control.running ? (
              <Square className="h-3.5 w-3.5" />
            ) : (
              <CalendarClock className="h-3.5 w-3.5" />
            )}
            {schedules.control.label}
          </Button>
        )}
        <Button
          size="sm"
          variant={action.kind === 'start' ? 'default' : 'outline'}
          className="h-7 text-xs"
          disabled={action.kind === 'busy'}
          onClick={handleAction}
        >
          {action.kind === 'stop' || action.kind === 'cancel' ? (
            <Square className="h-3.5 w-3.5" />
          ) : action.kind === 'busy' ? (
            <Loader2 className="h-3.5 w-3.5 animate-spin" />
          ) : (
            <Play className="h-3.5 w-3.5" />
          )}
          {action.label}
        </Button>
        {trailing}
      </div>
    </div>
  )
}

function parseTime(iso: string | undefined): number | null {
  const time = iso ? Date.parse(iso) : Number.NaN
  return Number.isNaN(time) ? null : time
}
