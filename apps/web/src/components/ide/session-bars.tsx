import { Button } from '../ui/button'

/** The strip that names each pane of the session panel and holds its controls. One fixed height, so the panes' rules meet in a line. */
export const PANE_HEADER = 'flex h-10 shrink-0 items-center gap-1.5 overflow-hidden px-3'

/** A warning strip about the session, with the one thing that fixes it when something does. */
export function SessionNotice({
  text,
  action,
  onAction,
  offReason,
}: {
  text: string
  action?: string
  onAction?: () => void
  /** Why that can't be done now, when it can't. */
  offReason?: string
}) {
  return (
    <div
      role="status"
      className="flex items-center gap-2 rounded-md border border-status-warning/30 bg-tone-warn px-2.5 py-1.5 text-xs text-foreground/80"
    >
      <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-status-warning" />
      <span className="min-w-0 flex-1 break-words">{text}</span>
      {action && (
        <Button
          size="sm"
          variant="outline"
          onClick={onAction}
          disabled={offReason !== undefined}
          title={offReason}
          className="h-6 px-2 text-xs"
        >
          {action}
        </Button>
      )}
    </div>
  )
}
