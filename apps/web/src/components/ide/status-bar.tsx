import { Command, PanelBottom, Search, Workflow } from 'lucide-react'
import { useShallow } from 'zustand/react/shallow'
import { IDE_SHORTCUTS, formatShortcut, type IdeShortcutId } from '../../lib/ide/shortcuts'
import type { SessionStatus, StatusTone } from '../../lib/ide/status-bar'
import { isMacPlatform } from '../../lib/platform'
import { cn } from '../../lib/utils'
import { useIdeLayoutStore } from '../../stores/ide-layout-store'
import { useIdeStore } from '../../stores/ide-store'
import {
  CursorItem,
  ProblemsItem,
  ReadOnlyNote,
  StatusBarFrame,
  StatusItem,
  StatusKeys,
} from './status-bar-parts'

const DOT: Record<StatusTone, string> = {
  idle: 'bg-muted-foreground',
  ok: 'bg-status-success',
  warn: 'bg-status-warning',
  info: 'bg-status-info',
  error: 'bg-status-error',
}

interface StatusBarProps {
  /** Null while the workflow has no test session. */
  session: SessionStatus | null
  errors: number
  warnings: number
  activePath: string | null
  readOnly: boolean
  onShowSession: () => void
  onShowProblems: () => void
}

/** The line under the workspace: what is wrong, how to find things, and the two panels to show. */
export function StatusBar({
  session,
  errors,
  warnings,
  activePath,
  readOnly,
  onShowSession,
  onShowProblems,
}: StatusBarProps) {
  const showDialog = useIdeStore((s) => s.showDialog)
  const { dockOpen, previewOpen, toggleDock, togglePreview } = useIdeLayoutStore(
    useShallow((s) => ({
      dockOpen: s.dockOpen,
      previewOpen: s.previewOpen,
      toggleDock: s.toggleDock,
      togglePreview: s.togglePreview,
    })),
  )
  const isMac = isMacPlatform()
  const hint = (id: IdeShortcutId) => formatShortcut(IDE_SHORTCUTS[id], isMac)

  function handleQuickOpen() {
    showDialog('quickOpen')
  }

  function handlePalette() {
    showDialog('palette')
  }

  return (
    <StatusBarFrame>
      <ProblemsItem errors={errors} warnings={warnings} onClick={onShowProblems} />
      <StatusItem onClick={handleQuickOpen} title="Go to file">
        <Search aria-hidden="true" className="size-3.5" />
        Go to file
        <StatusKeys>{hint('quickOpen')}</StatusKeys>
      </StatusItem>
      <StatusItem onClick={handlePalette} title="Every command, by name">
        <Command aria-hidden="true" className="size-3.5" />
        Commands
        <StatusKeys>{hint('commandPalette')}</StatusKeys>
      </StatusItem>
      {session && (
        <StatusItem onClick={onShowSession} title="Show the test session">
          <span className={cn('h-1.5 w-1.5 rounded-full', DOT[session.tone])} />
          <span className={cn(session.tone === 'warn' && 'text-status-warning')}>
            {session.label}
          </span>
        </StatusItem>
      )}
      <span className="flex-1" />
      {readOnly && <ReadOnlyNote />}
      {activePath && <CursorItem />}
      <StatusItem
        onClick={toggleDock}
        title={`Problems, Test session and Quick test (${hint('toggleDock')})`}
        on={dockOpen}
      >
        <PanelBottom aria-hidden="true" className="size-3.5" />
        {dockOpen ? 'Hide panel' : 'Show panel'}
      </StatusItem>
      <StatusItem
        onClick={togglePreview}
        title={`The canvas beside the code (${hint('togglePreview')})`}
        on={previewOpen}
      >
        <Workflow aria-hidden="true" className="size-3.5" />
        {previewOpen ? 'Hide canvas' : 'Show canvas'}
      </StatusItem>
    </StatusBarFrame>
  )
}
