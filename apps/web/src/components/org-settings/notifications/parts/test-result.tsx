import { cn } from '../../../../lib/utils'

/** What a test came to; `null` once it arrived. */
export interface TestOutcome {
  error: string | null
}

/** How a test went, read out when it is known. */
export function TestResult({ outcome }: { outcome: TestOutcome | undefined }) {
  return (
    <p
      role="status"
      className={cn(
        'text-xs empty:hidden',
        outcome?.error ? 'text-status-error' : 'text-status-success',
      )}
    >
      {outcome && (outcome.error ?? 'Test sent. Check the channel.')}
    </p>
  )
}
