import { useShallow } from 'zustand/react/shallow'
import { runStartChanges } from '../../lib/trigger/run-start-changes'
import { useWorkflowStore } from '../../stores/workflow-store'
import { EditorBanner } from '../ide/editor-banner'
import { Banner } from '../ui/banner'

/** The unsaved Trigger node changes, as lines; empty when there are none. */
function usePendingRunStartChanges(): string[] {
  const { saved, next, hasVersion, kind } = useWorkflowStore(
    useShallow((s) => ({
      saved: s.savedTrigger,
      next: s.trigger,
      hasVersion: s.graphHash !== null,
      kind: s.kind,
    })),
  )
  return runStartChanges({ saved, next, hasVersion, kind })
}

/** One line, however many changes: a banner over the work, not a list. */
function Lines({ lines }: { lines: string[] }) {
  return <>{lines.join(' ')}</>
}

/** Over the canvas while an unsaved change to the Trigger node changes how runs start. */
export function CanvasTriggerChangesBanner() {
  const lines = usePendingRunStartChanges()
  if (lines.length === 0) return null
  return (
    <div role="status" className="max-w-4xl">
      <Banner tone="warn">
        <Lines lines={lines} />
      </Banner>
    </div>
  )
}

/** Over Code's editor for the same changes. */
export function CodeTriggerChangesBanner() {
  const lines = usePendingRunStartChanges()
  if (lines.length === 0) return null
  return (
    <EditorBanner tone="warn">
      <Lines lines={lines} />
    </EditorBanner>
  )
}
