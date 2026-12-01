import { useState } from 'react'
import { Lock, Pencil, Play } from 'lucide-react'
import type { ItemHead } from '@awaitstep/ir'
import { runPath, type WorkspaceSlugs } from '../../lib/dashboard-paths'
import { useWorkflowLinks } from '../../lib/workflows/detail-links'
import { TriggerDialog } from '../canvas/trigger-dialog'
import { RouterShellLink, useGoTo } from '../navigation/router-shell-link'
import { useAppShortcuts } from '../../hooks/use-app-shortcuts'
import { withShortcutHint } from '../../lib/shortcuts/hints'
import { isMacPlatform } from '../../lib/platform'
import { DeployButton } from '../overview/deploy-action'
import { EditableDescription, EditableName } from '../overview/editable-field'
import { Badge } from '../ui/badge'
import { Button, buttonVariants } from '../ui/button'
import { LinkTabs, type LinkTab } from '../ui/link-tabs'
import { StatusPill } from '../ui/status-pill'
import { FUNCTION_BADGE_TITLE } from '../workflows/function-copy'
import { FunctionCallDialog } from './function-call-dialog'
import { ItemActionsMenu } from './item-actions-menu'
import { neverDeployed } from './item-head-context'
import { useLockDeployed } from './use-lock-deployed'
import { useEditorAccess } from '../../contexts/editor-scope-context'

export type ItemTab = 'overview' | 'runs' | 'deployments'

interface ItemHeaderProps {
  slugs: WorkspaceSlugs
  head: ItemHead
  tab: ItemTab
}

/**
 * A workflow or function's head (boards `WorkflowDetail`, `FunctionDetail`):
 * its name and state, Open editor · Deploy · Trigger (a function: Open editor · Call ·
 * Publish) · ⋯, the lock banner,
 * and its Overview/Runs/Deployments tabs. Both kinds read the same.
 */
export function ItemHeader({ slugs, head, tab }: ItemHeaderProps) {
  const links = useWorkflowLinks(head.id)
  // Edit in place only where the API would take it (a Viewer would get a 403).
  const { canEdit } = useEditorAccess()
  const goTo = useGoTo()
  const isMac = isMacPlatform()
  const [triggerOpen, setTriggerOpen] = useState(false)
  const isFunction = head.kind === 'script'
  const live = head.live
  const isLive = live !== null
  const locked = live?.locked ?? false
  const draft = neverDeployed(head)
  const editorHref = links.editor(head.currentVersionId ? 'ide' : 'canvas')
  const callTitle = isLive
    ? withShortcutHint('Call this function', 'run', isMac)
    : 'Publish it first'
  const triggerTitle = isLive ? withShortcutHint('Trigger a run', 'run', isMac) : 'Deploy it first'

  function handleOpenTrigger() {
    setTriggerOpen(true)
  }

  function handleCloseTrigger() {
    setTriggerOpen(false)
  }

  function handleGoOverview() {
    goTo(links.overview)
  }

  function handleGoRuns() {
    goTo(links.runs)
  }

  function handleGoDeployments() {
    goTo(links.deployments)
  }

  function handleOpenEditor() {
    goTo(editorHref)
  }

  useAppShortcuts('workflow', {
    goItemOverview: handleGoOverview,
    goItemRuns: handleGoRuns,
    goItemDeployments: handleGoDeployments,
    openEditor: handleOpenEditor,
    run: isLive ? handleOpenTrigger : undefined,
  })

  function runHrefFor(runId: string) {
    return runPath(slugs, head, runId)
  }

  // A draft's tabs carry no counts (24f).
  const tabs: LinkTab[] = [
    { key: 'overview', label: 'Overview', href: links.overview },
    { key: 'runs', label: 'Runs', href: links.runs, count: draft ? undefined : head.runCount },
    {
      key: 'deployments',
      label: 'Deployments',
      href: links.deployments,
      count: draft ? undefined : head.deployCount,
    },
  ]

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="flex min-w-0 flex-1 basis-64 flex-col gap-1.5">
          <div className="flex min-w-0 flex-wrap items-center gap-2.5">
            <EditableName
              workflowId={head.id}
              initialValue={head.name}
              readOnly={!canEdit}
              className="-ml-2 text-2xl tracking-tight"
            />
            {isFunction && (
              <Badge variant="info" title={FUNCTION_BADGE_TITLE}>
                Function
              </Badge>
            )}
            {/* Live reads in the band below; only a draft says so up here (24a, 24f). */}
            {draft && <StatusPill status="draft" />}
            {locked && (
              <Badge variant="warning">
                <Lock aria-hidden="true" className="size-3" />
                Locked
              </Badge>
            )}
          </div>
          {/* Edited in place, as v1's overview did: the only place to rename it. */}
          <EditableDescription
            workflowId={head.id}
            initialValue={head.description ?? ''}
            readOnly={!canEdit}
            className="-ml-2 text-sm"
          />
        </div>
        <div className="flex shrink-0 items-center gap-2">
          <RouterShellLink
            href={editorHref}
            title={withShortcutHint('Open the editor', 'openEditor', isMac)}
            className={buttonVariants({ variant: 'outline', size: 'sm', className: 'gap-1.5' })}
          >
            <Pencil aria-hidden="true" className="size-3.5" />
            Open editor
          </RouterShellLink>
          {/* A function is called, between the editor and Publish (24i); a workflow is triggered. */}
          {isFunction && (
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="gap-1.5"
              title={callTitle}
              disabled={!isLive}
              onClick={handleOpenTrigger}
            >
              <Play aria-hidden="true" className="size-3.5" />
              Call
            </Button>
          )}
          <DeployButton
            workflowId={head.id}
            currentVersionId={head.currentVersionId}
            kind={head.kind}
            deployBlocked={head.deployBlocked}
            shortcut
          />
          {!isFunction && (
            <Button
              type="button"
              variant="outline"
              size="icon"
              className="size-8"
              aria-label="Trigger a run"
              title={triggerTitle}
              disabled={!isLive}
              onClick={handleOpenTrigger}
            >
              <Play aria-hidden="true" className="size-3.5" />
            </Button>
          )}
          <ItemActionsMenu slugs={slugs} head={head} />
        </div>
      </div>
      {locked && live?.versionId && live.version !== null && (
        <LockBanner
          workflowId={head.id}
          versionId={live.versionId}
          version={live.version}
          canUnlock={canEdit}
        />
      )}
      <LinkTabs label="Item pages" tabs={tabs} activeKey={tab} />
      {triggerOpen &&
        (isFunction ? (
          <FunctionCallDialog
            workflowId={head.id}
            runHref={runHrefFor}
            onClose={handleCloseTrigger}
          />
        ) : (
          <TriggerDialog workflowId={head.id} onClose={handleCloseTrigger} />
        ))}
    </div>
  )
}

/**
 * The newest live version is locked: what that stops, and the way out. It is
 * the version lock the Versions list always had; only replacing it on the
 * accounts it runs on is off.
 */
interface LockBannerProps {
  workflowId: string
  versionId: string
  version: number
  canUnlock: boolean
}

function LockBanner({ workflowId, versionId, version, canUnlock }: LockBannerProps) {
  const lock = useLockDeployed(workflowId, versionId)

  function handleUnlock() {
    lock.mutate(false)
  }

  return (
    <div className="flex flex-wrap items-center gap-3 rounded border border-status-warning/30 bg-status-warning/5 px-4 py-3">
      <Lock aria-hidden="true" className="size-4 shrink-0 text-status-warning" />
      <p className="flex-1 text-sm text-foreground">
        v{version} is locked · it can’t be replaced where it’s live
      </p>
      {canUnlock && (
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={handleUnlock}
          loading={lock.isPending}
        >
          Unlock
        </Button>
      )}
    </div>
  )
}
