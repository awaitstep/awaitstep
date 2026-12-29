import type { ReactNode } from 'react'
import { Download, FileKey, PanelLeft } from 'lucide-react'
import type { GeneratedFile } from '@awaitstep/codegen'
import { IDE_SHORTCUTS, formatShortcut } from '../../lib/ide/shortcuts'
import { isMacPlatform } from '../../lib/platform'
import { useIdeLayoutStore, type SideBarTab } from '../../stores/ide-layout-store'
import { Button } from '../ui/button'
import { SearchPanel } from './search-panel'
import { SideBarTabs, sideBarPanelId, sideBarTabId } from './side-bar-tabs'
import { VARIABLES_BUTTON, type SideBarTools } from './side-bar-tools'

interface SideBarProps {
  /** The Files view; kept mounted while another shows, so its folds and focus survive. */
  explorer: ReactNode
  /** The Steps view; kept mounted like the others. */
  steps: ReactNode
  /** Every file as the editor has it, drafts included. */
  files: ReadonlyMap<string, GeneratedFile>
  tools: SideBarTools
  /** Esc in either view: focus goes back to the editor. */
  onEscape: () => void
}

/** The left panel: Steps, Files and Search, one showing at a time, with the workflow's own tools under them. */
export function SideBar({ explorer, steps, files, tools, onEscape }: SideBarProps) {
  const tab = useIdeLayoutStore((s) => s.sideBarTab)
  const toggleExplorer = useIdeLayoutStore((s) => s.toggleExplorer)
  const isMac = isMacPlatform()

  return (
    <div className="flex h-full flex-col bg-card">
      <div className="flex h-11 shrink-0 items-center justify-between gap-2 border-b border-border pl-4 pr-2">
        <SideBarTabs />
        <Button
          type="button"
          variant="ghost"
          size="icon"
          onClick={toggleExplorer}
          aria-label="Fold side bar"
          title={`Fold side bar (${formatShortcut(IDE_SHORTCUTS.toggleExplorer, isMac)})`}
          className="size-7 shrink-0 text-muted-foreground"
        >
          <PanelLeft />
        </Button>
      </div>
      <div className="min-h-0 flex-1">
        <SideBarPanel id="steps" shown={tab === 'steps'}>
          {steps}
        </SideBarPanel>
        <SideBarPanel id="explorer" shown={tab === 'explorer'}>
          {explorer}
        </SideBarPanel>
        <SideBarPanel id="search" shown={tab === 'search'}>
          <SearchPanel files={files} active={tab === 'search'} onEscape={onEscape} />
        </SideBarPanel>
      </div>
      <div className="flex shrink-0 gap-1.5 border-t border-border p-2">
        <Button
          type="button"
          variant="secondary"
          size="sm"
          onClick={tools.onVariables}
          disabled={tools.variablesOff !== undefined}
          title={
            tools.variablesOff ??
            `Environment variables (${formatShortcut(IDE_SHORTCUTS.envVars, isMac)})`
          }
          className="min-w-0 flex-1 px-2"
          {...{ [VARIABLES_BUTTON]: '' }}
        >
          <FileKey />
          Variables
        </Button>
        <Button
          type="button"
          variant="secondary"
          size="sm"
          onClick={tools.onExport}
          disabled={!tools.canExport}
          title={tools.exportTitle}
          className="min-w-0 flex-1 px-2"
        >
          <Download />
          Export
        </Button>
      </div>
    </div>
  )
}

function SideBarPanel({
  id,
  shown,
  children,
}: {
  id: SideBarTab
  shown: boolean
  children: ReactNode
}) {
  return (
    <div
      role="tabpanel"
      id={sideBarPanelId(id)}
      aria-labelledby={sideBarTabId(id)}
      hidden={!shown}
      className="h-full"
    >
      {children}
    </div>
  )
}
