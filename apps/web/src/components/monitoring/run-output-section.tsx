import type { RunPageRun } from '@awaitstep/ir'
import { CopyIconButton } from '../ui/copy-icon-button'
import { RunSection } from './parts/run-section'

interface RunOutputSectionProps {
  run: RunPageRun
  open: boolean
  onToggle: () => void
}

/** What the run as a whole returned, or why there is nothing to show. */
export function RunOutputSection({ run, open, onToggle }: RunOutputSectionProps) {
  const text = run.status === 'complete' && run.output ? prettyJson(run.output) : null
  return (
    <RunSection
      title="Run output"
      actions={text !== null && <CopyIconButton value={text} label="Run output" />}
      open={open}
      onToggle={onToggle}
    >
      {text === null ? (
        <p className="px-3 py-3 text-sm sm:px-4 sm:py-4 text-muted-foreground">
          {noOutput(run.status)}
        </p>
      ) : (
        <pre
          tabIndex={0}
          aria-label="Run output"
          className="max-h-[480px] overflow-auto px-3 py-2.5 font-mono text-xs leading-relaxed sm:px-4 sm:py-3.5 sm:text-sm text-foreground/80 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
        >
          {text}
        </pre>
      )}
    </RunSection>
  )
}

function noOutput(status: string): string {
  if (status === 'complete') return 'The run returned nothing.'
  if (status === 'errored') return 'The run failed before it returned anything.'
  if (status === 'terminated') return 'The run was terminated before it returned anything.'
  return 'The run hasn’t finished yet.'
}

function prettyJson(text: string): string {
  try {
    return JSON.stringify(JSON.parse(text), null, 2)
  } catch {
    return text
  }
}
