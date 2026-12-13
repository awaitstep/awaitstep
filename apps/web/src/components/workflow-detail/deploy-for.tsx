import { DeployButton } from '../overview/deploy-action'
import { useItemTabs } from './item-head-context'

/** Deploy, as the header's: checks the latest version, then the Deploy page (24f's empty states). */
export function DeployFor() {
  const { head } = useItemTabs()
  if (!head) return null
  return (
    <DeployButton workflowId={head.id} currentVersionId={head.currentVersionId} kind={head.kind} />
  )
}
