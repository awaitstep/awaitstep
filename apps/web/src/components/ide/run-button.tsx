import { Play } from 'lucide-react'
import { IDE_SHORTCUTS, formatShortcut } from '../../lib/ide/shortcuts'
import { isMacPlatform } from '../../lib/platform'
import { Button } from '../ui/button'

export interface RunButtonProps {
  label: string
  onRun: () => void
}

/** Runs the open step on its own. Its shortcut runs whatever the open file can: a step, or the workflow. */
export function RunButton({ label, onRun }: RunButtonProps) {
  const hint = formatShortcut(IDE_SHORTCUTS.run, isMacPlatform())
  return (
    <Button
      type="button"
      size="sm"
      variant="outline"
      onClick={onRun}
      title={`Run this step on its own (${hint})`}
      className="h-7 gap-1.5 px-2.5 text-xs"
    >
      <Play className="size-3.5" />
      {label}
    </Button>
  )
}
