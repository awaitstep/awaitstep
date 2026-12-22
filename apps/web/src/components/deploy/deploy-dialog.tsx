import { useEffect } from 'react'
import { useDeployDialogStore } from '../../stores/deploy-dialog-store'
import { DeployBody } from '../workflow-detail/deploy-body'
import { Dialog, DialogContent } from '../ui/dialog'
import { OverlayBody, OverlayHeader } from '../ui/overlay-parts'

/** The Deploy page in a modal, shared by Canvas and Code. Shows only for the workflow being edited. */
export function DeployDialogHost({ workflowId }: { workflowId: string }) {
  const open = useDeployDialogStore((s) => s.open && s.workflowId === workflowId)
  const attachHost = useDeployDialogStore((s) => s.attachHost)
  const closeDeploy = useDeployDialogStore((s) => s.closeDeploy)

  // The store outlives the editor: leaving by any link in the dialog, or Back, closes it.
  useEffect(() => attachHost(), [attachHost])

  function handleOpenChange(next: boolean) {
    if (!next) closeDeploy()
  }

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      {open && <DeployDialogContent workflowId={workflowId} onClose={closeDeploy} />}
    </Dialog>
  )
}

function DeployDialogContent({ workflowId, onClose }: { workflowId: string; onClose: () => void }) {
  return (
    <DialogContent size="3xl" layout="sectioned">
      <OverlayHeader
        title="Deploy"
        description="Choose the account and settings, then deploy."
        divided
      />
      <OverlayBody>
        <DeployBody
          workflowId={workflowId}
          versionId={undefined}
          showHeader={false}
          onCancel={onClose}
        />
      </OverlayBody>
    </DialogContent>
  )
}
