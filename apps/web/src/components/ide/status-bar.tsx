import {
  CircleCheck,
  CircleX,
  Command,
  Lock,
  PanelBottom,
  Search,
  TriangleAlert,
  Workflow,
} from 'lucide-react'
import { useShallow } from 'zustand/react/shallow'
import { IDE_SHORTCUTS, formatShortcut, type IdeShortcutId } from '../../lib/ide/shortcuts'
import type { SessionStatus, StatusTone } from '../../lib/ide/status-bar'
import { isMacPlatform } from '../../lib/platform'
import { cn } from '../../lib/utils'
import { useIdeLayoutStore } from '../../stores/ide-layout-store'
import { useIdeStore } from '../../stores/ide-store'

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

const count = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`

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
  const cursor = useIdeStore((s) => s.cursor)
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

  function handleGoToLine() {
    useIdeStore.getState().editorHandle?.trigger('editor.action.gotoLine')
  }

  function handleQuickOpen() {
    showDialog('quickOpen')
  }

  function handlePalette() {
    showDialog('palette')
  }

  return (
    <div
      aria-label="Workspace status"
      className="flex h-8 shrink-0 items-center gap-0.5 border-t border-border bg-card px-2 text-2xs text-muted-foreground"
    >
      <Item onClick={onShowProblems} title="Show problems">
        {errors === 0 && warnings === 0 ? (
          <>
            <CircleCheck aria-hidden="true" className="size-3.5 text-status-success" />
            No problems
          </>
        ) : (
          <>
            {errors > 0 && (
              <span className="flex items-center gap-1 text-status-error">
                <CircleX aria-hidden="true" className="size-3.5" />
                {count(errors, 'error')}
              </span>
            )}
            {warnings > 0 && (
              <span className="flex items-center gap-1 text-status-warning">
                <TriangleAlert aria-hidden="true" className="size-3.5" />
                {count(warnings, 'warning')}
              </span>
            )}
          </>
        )}
      </Item>
      <Item onClick={handleQuickOpen} title="Go to file">
        <Search aria-hidden="true" className="size-3.5" />
        Go to file
        <Keys>{hint('quickOpen')}</Keys>
      </Item>
      <Item onClick={handlePalette} title="Every command, by name">
        <Command aria-hidden="true" className="size-3.5" />
        Commands
        <Keys>{hint('commandPalette')}</Keys>
      </Item>
      {session && (
        <Item onClick={onShowSession} title="Show the test session">
          <span className={cn('h-1.5 w-1.5 rounded-full', DOT[session.tone])} />
          <span className={cn(session.tone === 'warn' && 'text-status-warning')}>
            {session.label}
          </span>
        </Item>
      )}
      <span className="flex-1" />
      {readOnly && (
        <span
          className="inline-flex items-center gap-1 px-2"
          title="This file can’t be edited here"
        >
          <Lock className="h-3 w-3" />
          Read-only
        </span>
      )}
      {activePath && (
        <Item onClick={handleGoToLine} title="Go to line">
          <span className="tabular-nums">
            Ln {cursor.line}, Col {cursor.column}
          </span>
        </Item>
      )}
      <Item
        onClick={toggleDock}
        title={`Problems, Test session and Quick test (${hint('toggleDock')})`}
        on={dockOpen}
      >
        <PanelBottom aria-hidden="true" className="size-3.5" />
        {dockOpen ? 'Hide panel' : 'Show panel'}
      </Item>
      <Item
        onClick={togglePreview}
        title={`The canvas beside the code (${hint('togglePreview')})`}
        on={previewOpen}
      >
        <Workflow aria-hidden="true" className="size-3.5" />
        {previewOpen ? 'Hide canvas' : 'Show canvas'}
      </Item>
    </div>
  )
}

function Keys({ children }: { children: string }) {
  return <kbd className="font-sans text-muted-foreground/80">{children}</kbd>
}

function Item({
  onClick,
  title,
  on = false,
  children,
}: {
  onClick: () => void
  title: string
  /** What it shows is on screen. */
  on?: boolean
  children: React.ReactNode
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      title={title}
      className={cn(
        'inline-flex h-6 shrink-0 items-center gap-1.5 whitespace-nowrap rounded px-2 transition-colors hover:bg-muted/70 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
        on && 'bg-muted/70 text-foreground',
      )}
    >
      {children}
    </button>
  )
}
