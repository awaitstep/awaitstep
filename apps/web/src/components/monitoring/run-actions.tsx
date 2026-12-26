import { useState } from 'react'
import { Pause, Play, Square } from 'lucide-react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { Button } from '../ui/button'
import { ConfirmDialog } from '../ui/confirm-dialog'
import { defineToast, upstreamLine } from '../../lib/action-toast'
import { runPageKey } from '../../lib/run-page-cache'
import { useApi } from '../../contexts/api-client-context'
import { itemPageKey } from '../../lib/workflows/item-page-cache'

type RunAction = 'pause' | 'resume' | 'terminate'

const DONE: Record<RunAction, string> = {
  pause: 'Run paused',
  resume: 'Run resumed',
  terminate: 'Run terminated',
}

/** What pausing, resuming and terminating a run say. */
export const RUN_ACTION_TOAST = defineToast<RunAction>({
  success: (action) => DONE[action],
  error: (action, error) => upstreamLine(error, `Couldn’t ${action} the run`),
})

interface RunActionsProps {
  workflowId: string
  runId: string
  status: string
}

export function RunActions({ workflowId, runId, status }: RunActionsProps) {
  const api = useApi()
  const queryClient = useQueryClient()
  const [confirmingTerminate, setConfirmingTerminate] = useState(false)

  const actionMutation = useMutation({
    meta: { toast: RUN_ACTION_TOAST },
    mutationFn: (action: RunAction) => api.controlWorkflowRun(workflowId, runId, action),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: runPageKey(workflowId, runId), exact: true })
      queryClient.invalidateQueries({ queryKey: itemPageKey(workflowId) })
    },
  })

  const isPaused = status === 'paused'

  function handlePauseResume() {
    actionMutation.mutate(isPaused ? 'resume' : 'pause')
  }

  function handleAskTerminate() {
    setConfirmingTerminate(true)
  }

  function handleTerminate() {
    actionMutation.mutate('terminate', { onSettled: () => setConfirmingTerminate(false) })
  }

  // On a phone the icons stand alone, so the head stays one line.
  return (
    <div className="relative flex items-center gap-1">
      <Button
        variant="ghost"
        size="sm"
        className="gap-1.5 text-muted-foreground"
        onClick={handlePauseResume}
      >
        {isPaused ? (
          <>
            <Play className="h-3.5 w-3.5" />
            <span className="max-sm:sr-only">Resume</span>
          </>
        ) : (
          <>
            <Pause className="h-3.5 w-3.5" />
            <span className="max-sm:sr-only">Pause</span>
          </>
        )}
      </Button>
      <Button
        variant="ghost"
        size="sm"
        className="gap-1.5 text-status-error/60 hover:text-status-error"
        onClick={handleAskTerminate}
      >
        <Square className="h-3.5 w-3.5" />
        <span className="max-sm:sr-only">Terminate</span>
      </Button>
      <ConfirmDialog
        open={confirmingTerminate}
        onOpenChange={setConfirmingTerminate}
        title="Terminate this run?"
        description="It stops where it is and can’t be resumed."
        confirmLabel="Terminate"
        loading={actionMutation.isPending}
        onConfirm={handleTerminate}
      />
    </div>
  )
}
