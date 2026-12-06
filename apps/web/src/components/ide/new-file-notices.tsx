import { importSpecifier } from '../../lib/ide/project'
import { entryFileNotice } from '../../lib/trigger/run-start-changes'
import { useWorkflowStore } from '../../stores/workflow-store'
import { Button } from '../ui/button'
import { EditorBanner } from './editor-banner'

/** `handlers/scheduled.ts` with nothing to run it: the deploy would refuse. */
export function ScheduleBanner({ onOpenCanvas }: { onOpenCanvas: () => void }) {
  return (
    <EditorBanner
      tone="warn"
      actions={
        <Button size="sm" variant="outline" onClick={onOpenCanvas} className="h-6 px-2 text-xs">
          Open canvas
        </Button>
      }
    >
      This handler has no schedule yet. Add one on the Trigger node before you deploy.
    </EditorBanner>
  )
}

/** `handlers/fetch.ts` on a workflow whose deploys have no URL of their own AwaitStep can reach. */
export function FetchSkippedBanner() {
  return (
    <EditorBanner tone="info">
      Runs from AwaitStep skip this handler until the workflow has a URL of its own: a route, custom
      domain or workers.dev.
    </EditorBanner>
  )
}

/** One line over an empty module, so a new file is not a blank page. */
export function EmptyFileHint({ path }: { path: string }) {
  const specifier = importSpecifier(path)
  return (
    <p className="pointer-events-none absolute left-16 top-1 z-10 text-xs italic text-muted-foreground">
      {specifier ? `Export something, then import it as ${specifier}` : 'Empty file'}
    </p>
  )
}

/** Over `handlers/fetch.ts` / `handlers/scheduled.ts` while there is a Trigger node: whether its checks still run. */
export function TriggerEntryBanner({ path, source }: { path: string; source: string }) {
  const trigger = useWorkflowStore((s) => s.trigger)
  const notice = entryFileNotice({ path, source, trigger })
  if (!notice) return null
  return <EditorBanner tone={notice.tone}>{notice.text}</EditorBanner>
}
