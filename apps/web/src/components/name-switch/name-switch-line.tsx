import { useState } from 'react'
import type { NameSwitchDone } from '@awaitstep/ir'
import { actionToast, failureLine } from '../../lib/action-toast'
import { asksToSwitch } from '../../lib/workflows/name-switch'
import { useKeepOlderNames, useNameSwitchOffer } from '../../data/dashboard/name-switch'
import { useItemSlugs } from '../../contexts/editor-scope-context'
import { EditorBanner } from '../ide/editor-banner'
import { Button } from '../ui/button'
import { NameSwitchDialog } from './name-switch-dialog'

interface NameSwitchLineProps {
  workflowId: string
  /** The viewer may edit this version now: not a Viewer, not an older version, not while the Assistant works. */
  allowed: boolean
  onBeforeSwitch?: () => Promise<boolean>
  onSwitched: (done: NameSwitchDone) => void
}

/**
 * Asked once per workflow made before names in code were lowercase: keep the
 * older names, or see what switching changes. It has no close button, because
 * closing it is an answer.
 */
export function NameSwitchLine({
  workflowId,
  allowed,
  onBeforeSwitch,
  onSwitched,
}: NameSwitchLineProps) {
  const slugs = useItemSlugs()
  const offer = useNameSwitchOffer(slugs, workflowId, allowed)
  const keep = useKeepOlderNames(slugs, workflowId)
  const [open, setOpen] = useState(false)

  if (!allowed || !asksToSwitch(offer.data)) return null
  const { from, to } = offer.data.example

  function handleKeep() {
    keep.mutate(undefined, {
      onError: (err) => actionToast.error(failureLine(err, 'Couldn’t keep the older names')),
    })
  }

  function handleSee() {
    setOpen(true)
  }

  return (
    <>
      <EditorBanner
        tone="info"
        actions={
          <>
            <Button
              size="sm"
              variant="ghost"
              onClick={handleKeep}
              disabled={keep.isPending}
              className="h-6 px-2 text-xs"
            >
              Keep older names
            </Button>
            <Button size="sm" variant="outline" onClick={handleSee} className="h-6 px-2 text-xs">
              See changes
            </Button>
          </>
        }
      >
        This workflow uses older names in code, such as <code className="font-mono">{from}</code>.
        New workflows use <code className="font-mono">{to}</code>.
      </EditorBanner>
      <NameSwitchDialog
        workflowId={workflowId}
        open={open}
        onOpenChange={setOpen}
        onBeforeSwitch={onBeforeSwitch}
        onSwitched={onSwitched}
      />
    </>
  )
}
