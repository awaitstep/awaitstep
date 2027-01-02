import { useState } from 'react'
import type { NameSwitchDone, NameSwitchReview } from '@awaitstep/ir'
import { actionToast } from '../../lib/action-toast'
import { switchedLine } from '../../lib/workflows/name-switch'
import { EditorBanner } from '../ide/editor-banner'
import { NameSwitchLine } from './name-switch-line'

interface CodeNameSwitchProps {
  workflowId: string
  allowed: boolean
  /** Saves every unsaved file first; absent when nothing is unsaved. */
  onBeforeSwitch?: () => Promise<boolean>
  /** Opens the code of a node that needs a look. */
  onOpenNode: (nodeId: string) => void
}

/**
 * The offer in Code, under the tabs. Once switched, what needs a look stays
 * above the editor until it is closed, and the first such node's code opens.
 */
export function CodeNameSwitch({
  workflowId,
  allowed,
  onBeforeSwitch,
  onOpenNode,
}: CodeNameSwitchProps) {
  const [review, setReview] = useState<NameSwitchReview[]>([])

  function handleSwitched(done: NameSwitchDone) {
    if (done.review.length === 0) {
      actionToast.success(switchedLine(done))
      return
    }
    setReview(done.review)
    const first = done.review.find((one) => one.nodeId !== null)
    if (first?.nodeId) onOpenNode(first.nodeId)
  }

  function handleDismiss() {
    setReview([])
  }

  return (
    <>
      <NameSwitchLine
        workflowId={workflowId}
        allowed={allowed}
        onBeforeSwitch={onBeforeSwitch}
        onSwitched={handleSwitched}
      />
      {review.length > 0 && (
        <EditorBanner tone="info" onDismiss={handleDismiss}>
          <span className="font-medium">Review afterwards</span>
          <ul className="mt-1 flex flex-col gap-1">
            {review.map((one, index) => (
              <li key={index}>
                <span className="font-medium text-foreground">{one.name}</span>: {one.message}
              </li>
            ))}
          </ul>
        </EditorBanner>
      )}
    </>
  )
}
