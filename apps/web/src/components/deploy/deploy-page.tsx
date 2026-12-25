import { useMemo, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Cable, XCircle } from 'lucide-react'
import type { DeploymentConfigUiSchema } from '@awaitstep/codegen'
import type { ItemDeployLive } from '@awaitstep/ir'
import { projectPagePath } from '../../lib/dashboard-paths'
import { useFeatureOn } from '../../lib/feature-switches'
import { useItemSlugs } from '../../contexts/editor-scope-context'
import { useWorkflowLinks } from '../../lib/workflows/detail-links'
import { useDeployStream } from '../../hooks/use-deploy-stream'
import { useQueries, useApiReady } from '../../contexts/api-client-context'
import { cn } from '../../lib/utils'
import { failureLine } from '../../lib/action-toast'
import { Button, buttonVariants } from '../ui/button'
import { ConfirmDialog } from '../ui/confirm-dialog'
import { EmptyState } from '../ui/empty-state'
import { Bone } from '../ui/skeletons'
import { DeployAccountCard } from './deploy-account-card'
import {
  providerAccountPhrase,
  providerLabel,
  useProviderCapabilities,
} from '../../hooks/use-provider-capabilities'
import { phaseOfStage, type DeployOutcome } from './deploy-phases'
import { DeployPreviewCard } from './deploy-preview-card'
import { DeployProgressCard } from './deploy-progress-card'
import { DeployRunningCard } from './deploy-running-card'
import { deployViewDecision } from './deploy-page-model'
import { DeploySettings } from './deploy-settings'
import {
  buildHints,
  deployOverride,
  resetToDefaults,
  settingChanges,
  withoutBlankItems,
} from './deploy-settings-model'
import { DeploySummaryCard } from './deploy-summary-card'

type Config = Record<string, unknown>

interface DeployPageProps {
  workflowId: string
  versionId?: string
  /** The number of the version this deploy sends, when known. */
  version?: number
  /** The version this deploy sends is locked: nothing deploys it until it is unlocked. */
  versionLocked?: boolean
  /** What each account runs; undefined while it loads. */
  live: ItemDeployLive[] | undefined
  /** The account to start on (Roll back on one account's row), when it is one offered. */
  connectionId?: string
  kind?: 'workflow' | 'script'
  /** Closes the dialog it is in; without it, Cancel leads to the overview. */
  onCancel?: () => void
}

const LOCKED_HERE = 'The version deployed on this account is locked.'
const VERSION_LOCKED = 'This version is locked. Unlock it to deploy it.'
const NO_SETTINGS: DeploymentConfigUiSchema = { groups: [] }

/**
 * Deploy on one screen (25a–25f): the account and every setting on the left,
 * what this deploy changes and its progress on the right.
 */
export function DeployPage({
  workflowId,
  versionId,
  version,
  versionLocked = false,
  live: liveOnAccounts,
  connectionId: linkedConnectionId,
  kind,
  onCancel,
}: DeployPageProps) {
  const queries = useQueries()
  const capabilities = useProviderCapabilities()
  const ready = useApiReady()
  // Only the project's accounts, with its workspace's (else the project's) default
  // chosen: the API refuses a deploy with any other (23a).
  const targets = useQuery({ ...queries.itemPage.deployAccounts(workflowId), enabled: ready })
  const slugs = useItemSlugs()
  // The account card stays where the instance switches the Connections pages off; its link goes.
  const connectionsHref = useFeatureOn('connections.ui')
    ? projectPagePath(slugs, 'connections')
    : null
  const links = useWorkflowLinks(workflowId)
  const accounts = targets.data?.connections
  const [picked, setPicked] = useState<string | null>(null)
  // Asked beside the accounts, not after them: an account the project no longer
  // has answers with the default's settings, and the answer says whose they are.
  const settings = useQuery({
    ...queries.itemPage.deploySettings(workflowId, picked ?? linkedConnectionId),
    enabled: ready,
  })
  const linked = accounts?.some((c) => c.id === linkedConnectionId) ? linkedConnectionId : undefined
  const connectionId = settings.data?.accountId ?? picked ?? linked ?? targets.data?.defaultId ?? ''
  // Edits belong to the account they were made for; another account starts from its own.
  // `base` is the saved settings they started from: what a cleared setting is judged against.
  const [edits, setEdits] = useState<{ connectionId: string; config: Config; base: Config } | null>(
    null,
  )
  const [confirmingRollBack, setConfirmingRollBack] = useState(false)

  const stream = useDeployStream({ workflowId, versionId })
  const busy = stream.state !== 'idle'
  // Another tab (or another person) may already be deploying this workflow:
  // the read polls while one runs, so the page re-enables Deploy on its own.
  const inFlight = useQuery({ ...queries.itemPage.deployInFlight(workflowId), enabled: ready })
  const view = deployViewDecision({
    streamState: stream.state,
    streamDeploymentId: stream.deploymentId,
    inFlight: inFlight.data,
  })

  // A provider without a settings schema has nothing to show here, but can still deploy.
  const schema = useMemo(
    () => (settings.data ? (settings.data.uiSchema ?? NO_SETTINGS) : undefined),
    [settings.data],
  )
  const hints = useMemo(() => buildHints(schema ?? NO_SETTINGS), [schema])
  const stored = settings.data?.config
  const ownEdits = edits?.connectionId === connectionId ? edits : null
  const edited = ownEdits ? ownEdits.config : (stored ?? {})
  const base = ownEdits ? ownEdits.base : (stored ?? {})
  // What is sent, compared and previewed: list items left blank are dropped.
  const config = useMemo(
    () => (schema ? withoutBlankItems(schema, edited, hints) : edited),
    [schema, edited, hints],
  )
  // What the deploy and its preview are sent: the form's settings, a cleared one as null.
  const sent = useMemo(
    () => (schema ? deployOverride(schema, config, base) : config),
    [schema, config, base],
  )
  const selected = accounts?.find((c) => c.id === connectionId)
  const live = liveOnAccounts?.find((d) => d.accountId === connectionId)
  // Listed against what is live there: a deploy's own settings may not be the saved ones.
  const liveSettings = settings.data?.live ?? stored
  const changes =
    schema && liveSettings ? settingChanges(schema, config, liveSettings, hints) : null
  // An older version than the one live there: its code goes back, but the
  // variables are read as they are now, so Deploy asks first.
  const rollsBack = version !== undefined && live?.version != null && version < live.version

  function handlePick(id: string) {
    setPicked(id)
  }

  function handleChange(next: Config) {
    setEdits({ connectionId, config: next, base })
  }

  function handleReset() {
    if (schema && settings.data) {
      setEdits({
        connectionId,
        config: resetToDefaults(schema, edited, settings.data.defaults),
        base,
      })
    }
  }

  function startDeploy() {
    if (connectionId) void stream.startDeploy(connectionId, sent)
  }

  function handleDeploy() {
    if (rollsBack) setConfirmingRollBack(true)
    else startDeploy()
  }

  function handleConfirmRollBack() {
    setConfirmingRollBack(false)
    startDeploy()
  }

  function handleRetryTargets() {
    void targets.refetch()
  }

  function handleRetrySettings() {
    void settings.refetch()
  }

  if (targets.isError) {
    return (
      <EmptyState
        icon={XCircle}
        title="Couldn’t load the accounts"
        description={failureLine(targets.error, 'Try again.')}
        action={
          <Button variant="outline" size="sm" onClick={handleRetryTargets}>
            Try again
          </Button>
        }
      />
    )
  }

  if (!accounts) return <DeployPageSkeleton />

  if (accounts.length === 0) {
    return (
      <EmptyState
        icon={Cable}
        title="No account connected yet"
        description={
          connectionsHref
            ? `Deploy stays disabled until this project can reach ${providerAccountPhrase(capabilities)}. Add one on the project’s Connections page.`
            : `Deploy stays disabled until this project can reach ${providerAccountPhrase(capabilities)}.`
        }
        action={
          connectionsHref ? (
            <a
              href={connectionsHref}
              className={buttonVariants({ variant: 'outline', size: 'sm' })}
            >
              Open Connections
            </a>
          ) : undefined
        }
      />
    )
  }

  let settingsBody
  if (!connectionId) {
    settingsBody = (
      <p className="rounded border border-border bg-card px-5 py-4 text-sm text-muted-foreground">
        Pick an account to see its settings.
      </p>
    )
  } else if (settings.isError) {
    settingsBody = (
      <div
        role="alert"
        className="flex flex-wrap items-center gap-3 rounded border border-border bg-card px-5 py-4 text-sm text-muted-foreground"
      >
        <span className="flex-1">{failureLine(settings.error, 'Couldn’t load the settings.')}</span>
        <Button variant="outline" size="sm" onClick={handleRetrySettings}>
          Try again
        </Button>
      </div>
    )
  } else if (!settings.data || !schema) {
    settingsBody = <Bone className="h-80 w-full rounded" />
  } else {
    settingsBody = (
      <DeploySettings
        schema={schema}
        config={edited}
        defaults={settings.data.defaults}
        hints={hints}
        onChange={handleChange}
        onReset={handleReset}
      />
    )
  }

  let outcome: DeployOutcome = 'deploying'
  if (stream.state === 'success') outcome = 'success'
  else if (stream.state === 'cancelled') outcome = 'cancelled'
  else if (stream.state === 'error') outcome = stream.failure === 'connection' ? 'lost' : 'error'
  const verb = kind === 'script' ? 'Publish' : 'Deploy'
  let blockedReason: string | undefined
  if (versionLocked) blockedReason = VERSION_LOCKED
  else if (live?.locked) blockedReason = LOCKED_HERE
  const provider = providerLabel(capabilities, selected?.provider ?? 'cloudflare')

  return (
    <div className="flex flex-wrap items-start gap-5">
      <fieldset
        disabled={busy}
        className={cn('flex min-w-0 flex-[1.6_1_460px] flex-col gap-5', busy && 'opacity-50')}
      >
        <legend className="sr-only">Account and settings</legend>
        <DeployAccountCard
          accounts={accounts}
          selectedId={connectionId}
          defaultId={targets.data?.defaultId ?? null}
          connectionsHref={connectionsHref}
          disabled={busy}
          onPick={handlePick}
        />
        {settingsBody}
      </fieldset>

      <div className="flex min-w-0 flex-[1_1_300px] flex-col gap-5">
        {view.card === 'progress' ? (
          <DeployProgressCard
            outcome={outcome}
            reached={phaseOfStage(stream.reachedStage)}
            version={version}
            accountName={selected?.name}
            providerName={provider}
            startedAt={stream.startedAt}
            finishedAt={stream.finishedAt}
            workflowId={workflowId}
            dashboardUrl={stream.result?.dashboardUrl}
            warnings={stream.result?.warnings}
            kind={kind}
            error={stream.error}
            liveVersion={live?.version ?? null}
            deploymentsHref={links.deployments}
            overviewHref={links.overview}
            onRetry={startDeploy}
            onBack={stream.retry}
            canCancel={stream.canCancel}
            cancelPending={stream.cancelPending}
            cancelling={stream.cancelling}
            onCancel={stream.cancelDeploy}
          />
        ) : view.card === 'running' && view.running ? (
          <DeployRunningCard
            running={view.running}
            version={version}
            verb={verb}
            deploymentsHref={links.deployments}
          />
        ) : (
          <DeploySummaryCard
            workflowId={workflowId}
            version={version}
            live={live}
            liveKnown={liveOnAccounts !== undefined}
            accountName={selected?.name}
            changes={changes}
            verb={verb}
            blockedReason={blockedReason}
            pending={!settings.data || !liveOnAccounts}
            cancelHref={links.overview}
            onCancel={onCancel}
            onDeploy={handleDeploy}
          />
        )}
        {connectionId && settings.data && (
          <DeployPreviewCard
            workflowId={workflowId}
            connectionId={connectionId}
            versionId={versionId}
            config={sent}
            filename={settings.data.previewFilename}
          />
        )}
      </div>
      {rollsBack && (
        <ConfirmDialog
          open={confirmingRollBack}
          onOpenChange={setConfirmingRollBack}
          title={`Roll back to v${version}?`}
          description={`v${version}’s code goes out with the variables as they are now, not as they were when v${version} was deployed.`}
          confirmLabel={`Roll back to v${version}`}
          variant="warning"
          onConfirm={handleConfirmRollBack}
        />
      )}
    </div>
  )
}

function DeployPageSkeleton() {
  return (
    <div className="flex flex-wrap items-start gap-5" aria-busy="true">
      <div className="flex min-w-0 flex-[1.6_1_460px] flex-col gap-5">
        <Bone className="h-[74px] w-full rounded" />
        <Bone className="h-80 w-full rounded" />
      </div>
      <div className="flex min-w-0 flex-[1_1_300px] flex-col gap-5">
        <Bone className="h-72 w-full rounded" />
        <Bone className="h-12 w-full rounded" />
      </div>
    </div>
  )
}
