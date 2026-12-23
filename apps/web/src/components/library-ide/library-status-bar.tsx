import { PanelBottom, PanelRight, Search } from 'lucide-react'
import { useShallow } from 'zustand/react/shallow'
import { countBySeverity, type Problem } from '../../lib/ide/problems'
import { IDE_SHORTCUTS, formatShortcut } from '../../lib/ide/shortcuts'
import { filePathOfTab } from '../../lib/ide/tabs'
import { isMacPlatform } from '../../lib/platform'
import { useIdeLayoutStore } from '../../stores/ide-layout-store'
import { useIdeStore } from '../../stores/ide-store'
import {
  CursorItem,
  ProblemsItem,
  ReadOnlyNote,
  StatusBarFrame,
  StatusItem,
  StatusKeys,
} from '../ide/status-bar-parts'

interface LibraryStatusBarProps {
  problems: Problem[]
  isReadOnly: (path: string) => boolean
}

/** The Code view's status line, with this editor's two panels: Problems and Details. */
export function LibraryStatusBar({ problems, isReadOnly }: LibraryStatusBarProps) {
  const file = filePathOfTab(useIdeStore((s) => s.activePath))
  const { dockOpen, previewOpen, toggleDock, togglePreview, showDock } = useIdeLayoutStore(
    useShallow((s) => ({
      dockOpen: s.dockOpen,
      previewOpen: s.previewOpen,
      toggleDock: s.toggleDock,
      togglePreview: s.togglePreview,
      showDock: s.showDock,
    })),
  )
  const counts = countBySeverity(problems)
  const isMac = isMacPlatform()

  function handleShowProblems() {
    showDock('problems')
  }

  function handleQuickOpen() {
    useIdeStore.getState().showDialog('quickOpen')
  }

  return (
    <StatusBarFrame>
      <ProblemsItem errors={counts.error} warnings={counts.warning} onClick={handleShowProblems} />
      <StatusItem onClick={handleQuickOpen} title="Go to file">
        <Search aria-hidden="true" className="size-3.5" />
        Go to file
        <StatusKeys>{formatShortcut(IDE_SHORTCUTS.quickOpen, isMac)}</StatusKeys>
      </StatusItem>
      <span className="flex-1" />
      {file && isReadOnly(file) && <ReadOnlyNote />}
      {file && <CursorItem />}
      <StatusItem
        onClick={toggleDock}
        title={`Problems (${formatShortcut(IDE_SHORTCUTS.toggleDock, isMac)})`}
        on={dockOpen}
      >
        <PanelBottom aria-hidden="true" className="size-3.5" />
        {dockOpen ? 'Hide panel' : 'Show panel'}
      </StatusItem>
      <StatusItem
        onClick={togglePreview}
        title={`Versions and where it is used (${formatShortcut(IDE_SHORTCUTS.togglePreview, isMac)})`}
        on={previewOpen}
      >
        <PanelRight aria-hidden="true" className="size-3.5" />
        {previewOpen ? 'Hide details' : 'Show details'}
      </StatusItem>
    </StatusBarFrame>
  )
}
