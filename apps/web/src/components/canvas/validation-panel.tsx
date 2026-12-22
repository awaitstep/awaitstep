import { useReactFlow } from '@xyflow/react'
import { useWorkflowStore } from '../../stores/workflow-store'
import { useCanvasLayoutStore } from '../../stores/canvas-layout-store'
import type { PublishIssue } from '../../lib/validate-workflow'
import { cn } from '../../lib/utils'
import { BESIDE_CHECK_CARD, CheckCard, CheckIssueRow } from './check-card'

/** What stands in the way of a deploy, and what to look at before one. */
export function ValidationPanel() {
  const validationResult = useWorkflowStore((s) => s.validationResult)
  const clearValidation = useWorkflowStore((s) => s.clearValidation)
  const selectNode = useWorkflowStore((s) => s.selectNode)
  const { fitView } = useReactFlow()

  if (!validationResult) return null

  const errors = validationResult.issues.filter((i) => i.severity === 'error')
  const warnings = validationResult.issues.filter((i) => i.severity === 'warning')
  const counts = [
    errors.length > 0 && `${errors.length} to fix`,
    warnings.length > 0 && `${warnings.length} ${warnings.length === 1 ? 'warning' : 'warnings'}`,
  ].filter(Boolean)

  function handleOpenIssue(issue: PublishIssue) {
    if (!issue.nodeId) return
    selectNode(issue.nodeId)
    // The issue is about this step; its settings are where to fix it.
    useCanvasLayoutStore.getState().setInspectorOpen(true)
    void fitView({ nodes: [{ id: issue.nodeId }], duration: 300, ...BESIDE_CHECK_CARD })
  }

  return (
    <CheckCard
      title="Before you deploy"
      summary={
        <span
          className={cn(
            'font-medium',
            errors.length > 0
              ? 'text-status-error'
              : warnings.length > 0
                ? 'text-status-warning'
                : 'text-status-success',
          )}
        >
          {counts.length > 0 ? counts.join(' · ') : 'No problems'}
        </span>
      }
      onClose={clearValidation}
    >
      {counts.length > 0 &&
        [...errors, ...warnings].map((issue, index) => (
          <CheckIssueRow
            key={index}
            severity={issue.severity}
            nodeName={issue.nodeName}
            message={issue.message}
            onOpen={issue.nodeId ? () => handleOpenIssue(issue) : undefined}
          />
        ))}
    </CheckCard>
  )
}
