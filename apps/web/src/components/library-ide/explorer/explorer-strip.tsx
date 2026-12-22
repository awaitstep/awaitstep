import { PanelLeft } from 'lucide-react'
import { IDE_SHORTCUTS, formatShortcut } from '../../../lib/ide/shortcuts'
import { isMacPlatform } from '../../../lib/platform'
import { useIdeLayoutStore } from '../../../stores/ide-layout-store'
import { StripButton } from '../../ide/strip-button'
import { TooltipProvider } from '../../ui/tooltip'

/** The folded tree: a thin bar holding the button that opens it again. */
export function ExplorerStrip() {
  const toggleExplorer = useIdeLayoutStore((s) => s.toggleExplorer)
  const hint = formatShortcut(IDE_SHORTCUTS.toggleExplorer, isMacPlatform())

  return (
    <TooltipProvider delayDuration={150}>
      <div className="w-12 shrink-0 border-r border-border bg-card">
        <div className="flex h-11 items-center justify-center border-b border-border">
          <StripButton
            label="Open side bar"
            tip={`Open side bar (${hint})`}
            onClick={toggleExplorer}
          >
            <PanelLeft />
          </StripButton>
        </div>
      </div>
    </TooltipProvider>
  )
}
