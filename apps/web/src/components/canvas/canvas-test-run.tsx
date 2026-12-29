import type { ReactNode } from 'react'
import { X } from 'lucide-react'
import type { AssistantProposedDraft } from '@awaitstep/ir'
import type { AskedTest } from '../../hooks/use-steppy-test'
import { useTestSession } from '../../hooks/use-test-session'
import { useTestStartBlock } from '../../hooks/use-test-start-block'
import { useRunAction } from '../../hooks/use-run-action'
import { DECIDE_FIRST } from '../../lib/assistant/lay-proposal'
import { OWN_KEYS_ATTRIBUTE } from '../../lib/shortcuts/key-context'
import { SAVE_VERSION_FIRST } from '../../lib/ide/run-intent'
import { testRunIsLive, testRunToggle } from '../../lib/workflows/test-run-toggle'
import { useCanvasLayoutStore } from '../../stores/canvas-layout-store'
import { useWorkflowStore } from '../../stores/workflow-store'
import { RunConfirmDialog } from '../ide/run-confirm-dialog'
import { TestSessionPanel } from '../ide/test-session-panel'
import { Button } from '../ui/button'
import type { TopBarToggle } from '../workflows/unified-top-bar'

const UNSAVED_LINE = 'Your unsaved changes aren’t in this session.'

/** What the canvas shows of a test run: its button and its panel. */
export interface CanvasTestRunParts {
  toggle: TopBarToggle
  /** The panel under the graph, or null while it is hidden. */
  dock: ReactNode
}

interface CanvasTestRunProps {
  workflowId: string
  /** The workflow's current version, which a session runs; null when nothing is saved. */
  versionId: string | null
  /** The saved graph's hash; null when an older version is shown. */
  graphHash: string | null
  /** The canvas shows an older version than the one sessions run. */
  viewingOlder: boolean
  /** The graph has edits Save would write. */
  isDirty: boolean
  /** Why the viewer cannot start a run (a view-only role), when they cannot. */
  viewOnlyReason?: string | null
  /** Changes of Steppy wait: no new test starts, and a session may run them rather than what is saved. */
  undecided: boolean
  /** Those changes, as the canvas shows them. */
  proposed: AssistantProposedDraft | null
  /** Steppy is starting a test. */
  asked: AskedTest | null
  /** Saves the graph as a new version; resolves to whether it was written. */
  onSave: () => Promise<boolean>
  /** A script's session has no Instance pane. */
  kind?: 'workflow' | 'script'
  children: (parts: CanvasTestRunParts) => ReactNode
}

/**
 * The canvas's test run: the same session and the same panel as in Code,
 * under the graph. It owns the session while the canvas is mounted, so hiding
 * the panel keeps the output.
 */
export function CanvasTestRun({
  workflowId,
  versionId,
  graphHash,
  viewingOlder,
  isDirty,
  viewOnlyReason,
  undecided,
  proposed,
  asked,
  onSave,
  kind = 'workflow',
  children,
}: CanvasTestRunProps) {
  const open = useCanvasLayoutStore((s) => s.testRunOpen)
  const setOpen = useCanvasLayoutStore((s) => s.setTestRunOpen)
  const session = useTestSession({
    workflowId,
    versionId,
    viewingOlder,
    // The canvas does not hold the stored files' hashes: a save is a new version, which is compared.
    currentHashes: null,
    unsavedCount: isDirty ? 1 : 0,
    graphHash: undecided ? null : graphHash,
    asked,
  })
  const hasVersion = versionId !== null
  const startBlock = useTestStartBlock({
    workflowId,
    canStart: hasVersion && !viewOnlyReason,
    status: session.session?.status ?? null,
    starting: session.starting,
  })

  // One panel under the canvas at a time: a check's result makes way.
  function showPanel() {
    useWorkflowStore.setState({ simulationResult: null })
    setOpen(true)
  }

  function handleStart() {
    showPanel()
    void session.start()
  }

  function handleToggle() {
    if (open) setOpen(false)
    else showPanel()
  }

  function handleClose() {
    setOpen(false)
  }

  async function handleSaveAll() {
    return (await onSave()) ? 1 : 0
  }

  // The same Trigger as in Code: it asks before running a session that is behind what is saved.
  const runAction = useRunAction({
    workflowId,
    hasVersion,
    testSession: session,
    activeFile: null,
    onSaveAll: handleSaveAll,
  })

  const live = testRunIsLive(session.session?.status ?? null, session.starting)
  const held = undecided && !live ? DECIDE_FIRST : startBlock
  const toggle = testRunToggle({
    status: session.session?.status ?? null,
    starting: session.starting,
    open,
    blockedReason: viewOnlyReason ?? (hasVersion ? held : SAVE_VERSION_FIRST),
    onStart: handleStart,
    onToggle: handleToggle,
  })

  const dock = open && hasVersion && !viewOnlyReason && (
    <TestRunDock onClose={handleClose}>
      <TestSessionPanel
        session={session}
        proposed={proposed}
        onSaveAll={handleSaveAll}
        onTrigger={runAction.triggerSession}
        unsavedLine={UNSAVED_LINE}
        kind={kind}
        title="Test"
        headerAction={
          <Button
            variant="ghost"
            size="icon"
            className="size-7 text-muted-foreground [&_svg]:size-3.5"
            onClick={handleClose}
            title="Hide panel"
            aria-label="Hide panel"
          >
            <X />
          </Button>
        }
      />
    </TestRunDock>
  )

  return (
    <>
      {children({ toggle, dock: dock || null })}
      <RunConfirmDialog confirm={runAction.confirm} />
    </>
  )
}

/** The parts for a workflow with no row yet: there is nothing to run, and no session to ask for. */
export function unsavedTestRun(): CanvasTestRunParts {
  return {
    toggle: testRunToggle({
      status: null,
      starting: false,
      open: false,
      blockedReason: SAVE_VERSION_FIRST,
      onStart: () => {},
      onToggle: () => {},
    }),
    dock: null,
  }
}

function TestRunDock({ onClose, children }: { onClose: () => void; children: ReactNode }) {
  function handleKeyDown(event: React.KeyboardEvent<HTMLElement>) {
    // The canvas's own keys (delete, undo) must not act on what is typed here.
    event.stopPropagation()
    if (event.key === 'Escape') onClose()
  }

  return (
    <section
      aria-label="Test run"
      onKeyDown={handleKeyDown}
      {...{ [OWN_KEYS_ATTRIBUTE]: '' }}
      className="flex h-[42vh] min-h-64 shrink-0 flex-col border-t border-border bg-card"
    >
      {children}
    </section>
  )
}
