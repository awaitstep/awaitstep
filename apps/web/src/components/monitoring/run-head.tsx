import { Play } from 'lucide-react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import type { RunPageRun } from '@awaitstep/ir'
import { upstreamToast, type ActionToast } from '../../lib/action-toast'
import { isTerminalRunStatus } from '../../lib/run-steps'
import { runPath, type WorkspaceSlugs } from '../../lib/dashboard-paths'
import { useApi } from '../../contexts/api-client-context'
import { useGoTo } from '../navigation/router-shell-link'
import { CopyIconButton } from '../ui/copy-icon-button'
import { GuardedButton } from '../ui/guarded-button'
import { RunActions } from './run-actions'
import { RunStatusBadge } from './run-status-badge'
import { callOffReason } from '../workflow-detail/function-call'
import { itemPageKey } from '../../lib/workflows/item-page-cache'

// It opens the new run: that says it worked.
const RUN_AGAIN_TOAST: ActionToast = {
  success: null,
  error: upstreamToast('Couldn’t run it again'),
}

/** Runs that stopped short; a finished one isn't offered again (26b). */
const RETRYABLE = new Set(['errored', 'terminated'])

interface RunHeadProps {
  slugs: WorkspaceSlugs
  workflowId: string
  run: RunPageRun
  /** A function's run is a call: "Call …", and it can be made again whatever came back. */
  call?: boolean
}

/** "Run 16906129" (or "Call …"), its state, and the actions that fit it (26a/26b). */
export function RunHead({ slugs, workflowId, run, call = false }: RunHeadProps) {
  const api = useApi()
  const queryClient = useQueryClient()
  const goTo = useGoTo()
  const connectionId = run.connectionId
  // A function's call is made again at its account's URL: HTTP off or no URL there, it can't be.
  const callOff = callOffReason(run)

  const again = useMutation({
    meta: { toast: RUN_AGAIN_TOAST },
    mutationFn: () => api.runWorkflowAgain(workflowId, run.id, connectionId ?? ''),
    onSuccess: (next) => {
      void queryClient.invalidateQueries({ queryKey: itemPageKey(workflowId) })
      // A send-event payload sent again without the handler resumes a run: nothing new to open.
      if ('ok' in next && !('runId' in next)) return
      goTo(runPath(slugs, { id: workflowId }, 'runId' in next ? next.runId : next.id))
    },
  })

  function handleRunAgain() {
    again.mutate()
  }

  return (
    <div className="flex flex-col gap-0.5 sm:gap-1.5">
      <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 sm:gap-3">
        <h2 className="truncate text-lg font-semibold tracking-tight sm:text-2xl">
          {call ? 'Call' : 'Run'} <span className="font-mono">{shortRunId(run.instanceId)}</span>
        </h2>
        <RunStatusBadge status={run.status} />
        <span className="flex-1" />
        {!isTerminalRunStatus(run.status) && (
          <RunActions workflowId={workflowId} runId={run.id} status={run.status} />
        )}
        {(call || RETRYABLE.has(run.status)) && connectionId && (
          <GuardedButton
            size="sm"
            className="gap-1.5"
            offReason={callOff}
            disabled={again.isPending}
            onClick={handleRunAgain}
          >
            <Play aria-hidden="true" className="size-3.5" />
            {call ? 'Call again' : 'Run again'}
          </GuardedButton>
        )}
      </div>
      {/* The id an event is sent to (`instanceId`); a call has none of its own. */}
      {!run.isCall && (
        <p className="flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground">
          <span className="min-w-0 truncate font-mono text-foreground" title={run.instanceId}>
            {run.instanceId}
          </span>
          <CopyIconButton value={run.instanceId} label="Instance ID" />
        </p>
      )}
    </div>
  )
}

/** The instance id's head, enough to tell runs apart in a heading. */
export function shortRunId(instanceId: string): string {
  const id = instanceId.replace(/^call_/, '')
  return id.length > 12 ? id.slice(0, 8) : id
}
