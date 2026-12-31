import { CopyCommand } from '../ui/copy-command'

/** Said while the program serving the page is gone: the drawing stays, moving is off. */
export function LocalStoppedNote() {
  return (
    <div
      role="status"
      className="flex flex-wrap items-center gap-3 rounded-xl border border-border bg-card px-4 py-3 shadow-lg"
    >
      <p className="text-xs text-foreground">
        <strong className="font-semibold">The CLI has stopped.</strong> Start it again to move nodes
        and see changes.
      </p>
      <CopyCommand command="awaitstep dev" label="command" />
    </div>
  )
}
