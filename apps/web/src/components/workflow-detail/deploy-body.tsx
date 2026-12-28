import { useQuery } from '@tanstack/react-query'
import { XCircle } from 'lucide-react'
import { useWorkflowLinks } from '../../lib/workflows/detail-links'
import { failureLine } from '../../lib/action-toast'
import { DeployPage } from '../deploy/deploy-page'
import { RouterShellLink } from '../navigation/router-shell-link'
import { Badge } from '../ui/badge'
import { Button } from '../ui/button'
import { EmptyState } from '../ui/empty-state'
import { Bone } from '../ui/skeletons'
import { useQueries } from '../../contexts/api-client-context'
import { useEditorAccess } from '../../contexts/editor-scope-context'

interface DeployBodyProps {
  workflowId: string
  /** `?version=`: the version to deploy, when it isn't the current one. */
  versionId: string | undefined
  /** The account to start on, when the link names one. */
  connectionId?: string
  /** Hide the page heading when the body is inside a dialog that already names it. */
  showHeader?: boolean
  /** Closes the dialog it is in; without it, Cancel leads to the overview. */
  onCancel?: () => void
}

/** Deploy's head (25a): the title, the version going out ("v13 · draft"), the workflow's name. */
function DeployHeader({ name, pill }: { name: string; pill: string | null }) {
  return (
    <div className="flex flex-wrap items-center gap-3">
      <h1 className="text-2xl font-semibold tracking-tight text-foreground">Deploy</h1>
      {pill && <Badge className="px-2.5 py-1 text-xs">{pill}</Badge>}
      <span className="text-xs text-muted-foreground">{name}</span>
    </div>
  )
}

/**
 * Deploy: which version goes out, then the page. A version named in the URL
 * is looked up first, so the page always says which one it is — a link can't
 * ship an old version while the page reads as the latest.
 */
export function DeployBody({
  workflowId,
  versionId,
  connectionId,
  showHeader = true,
  onCancel,
}: DeployBodyProps) {
  const queries = useQueries()
  const links = useWorkflowLinks(workflowId)
  const { canDeploy, reason } = useEditorAccess()
  const deploy = useQuery({
    ...queries.itemPage.deploy(workflowId, versionId),
    enabled: canDeploy,
  })

  // A Viewer reaching Deploy by its URL: the API would refuse at the end.
  if (!canDeploy) {
    return (
      <p role="alert" className="text-sm text-muted-foreground">
        {reason ?? 'You can’t deploy in this workspace.'}{' '}
        <RouterShellLink href={links.overview} className="text-status-success ">
          Back to the overview
        </RouterShellLink>
        .
      </p>
    )
  }

  function handleRetry() {
    void deploy.refetch()
  }

  if (deploy.isError && !deploy.data) {
    return (
      <EmptyState
        icon={XCircle}
        title="Couldn’t load Deploy"
        description={failureLine(deploy.error, 'Try again.')}
        action={
          <Button variant="outline" size="sm" onClick={handleRetry}>
            Try again
          </Button>
        }
      />
    )
  }

  if (versionId && !deploy.data) return <Bone className="h-4 w-72" />

  const version = deploy.data?.version ?? null
  if (versionId && !version) {
    return (
      <p role="alert" className="text-sm text-muted-foreground">
        That version isn’t one of this workflow’s.{' '}
        <RouterShellLink href={links.deploy} className="text-status-success ">
          Deploy the latest instead
        </RouterShellLink>
        .
      </p>
    )
  }

  // Only the latest save's read can be waited out: the page shows without its number.
  let pill: string | null = null
  if (version) {
    if (!version.latest) pill = `v${version.number} · not the latest`
    else pill = version.draft ? `v${version.number} · draft` : `v${version.number}`
  }

  return (
    <div className="flex flex-col gap-5">
      {showHeader && <DeployHeader name={deploy.data?.name ?? ''} pill={pill} />}
      <DeployPage
        workflowId={workflowId}
        versionId={versionId}
        version={version?.number}
        versionLocked={version?.locked}
        live={deploy.data?.live}
        connectionId={connectionId}
        kind={deploy.data?.kind}
        onCancel={onCancel}
      />
    </div>
  )
}
