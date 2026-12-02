import { createFileRoute } from '@tanstack/react-router'
import { ItemTabsLayout } from '../../components/workflow-detail/item-tabs-layout'

// Overview, Runs and Deployments: one page whose head stays while its tab changes.
export const Route = createFileRoute('/_authed/$org/$project/$workspace/workflows_/$id/_tabs')({
  component: ItemTabsRoute,
})

function ItemTabsRoute() {
  const { id, ...slugs } = Route.useParams()
  return <ItemTabsLayout slugs={slugs} workflowId={id} />
}
