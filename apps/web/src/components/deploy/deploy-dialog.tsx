import { useDeployDialogStore } from '../../stores/deploy-dialog-store'
import { DeployBody } from '../workflow-detail/deploy-body'
import { Dialog, DialogContent } from '../ui/dialog'
import { OverlayBody, OverlayHeader } from '../ui/overlay-parts'

/** The Deploy page in a modal, shared by Canvas and Code. */
export function DeployDialogHost() {
  const workflowId = useDeployDialogStore((s) => s.workflowId)
  const open = useDeployDialogStore((s) => s.open)
  const closeDeploy = useDeployDialogStore((s) => s.closeDeploy)

  function handleOpenChange(next: boolean) {
    if (!next) closeDeploy()
  }

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      {open && workflowId && <DeployDialogContent workflowId={workflowId} />}
    </Dialog>
  )
}

function DeployDialogContent({ workflowId }: { workflowId: string }) {
  return (
    <DialogContent size="3xl" layout="sectioned">
      <OverlayHeader
        title="Deploy"
        description="Choose the account and settings, then deploy."
        divided
      />
      <OverlayBody>
        <DeployBody workflowId={workflowId} versionId={undefined} showHeader={false} />
      </OverlayBody>
    </DialogContent>
  )
}
