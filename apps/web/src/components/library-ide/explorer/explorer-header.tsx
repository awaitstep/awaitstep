import { PanelLeft } from 'lucide-react'
import { IDE_SHORTCUTS, formatShortcut } from '../../../lib/ide/shortcuts'
import { isMacPlatform } from '../../../lib/platform'
import { useIdeLayoutStore } from '../../../stores/ide-layout-store'
import { Button } from '../../ui/button'

/** The tree's header: its name, and the button that folds it away. */
export function ExplorerHeader() {
  const toggleExplorer = useIdeLayoutStore((s) => s.toggleExplorer)
  const hint = formatShortcut(IDE_SHORTCUTS.toggleExplorer, isMacPlatform())

  return (
    <div className="flex h-11 shrink-0 items-center justify-between gap-2 border-b border-border pl-4 pr-2">
      <span className="text-xs font-medium text-foreground">Files</span>
      <Button
        type="button"
        variant="ghost"
        size="icon"
        onClick={toggleExplorer}
        aria-label="Fold side bar"
        title={`Fold side bar (${hint})`}
        className="size-7 shrink-0 text-muted-foreground"
      >
        <PanelLeft />
      </Button>
    </div>
  )
}
