import { useState } from 'react'
import { Plus } from 'lucide-react'
import type { AssistantOwnModel, AssistantSettings } from '@awaitstep/ir'
import {
  useAssistantSettings,
  useSetAssistantOff,
  useSetModelOff,
} from '../../data/dashboard/assistant-settings'
import { useOrgAdmins } from '../../data/dashboard/pickers'
import { orgPath } from '../../lib/dashboard-paths'
import { NoAccessPanel } from '../access/parts/no-access-panel'
import { OrgSettingsIntro } from '../org-settings/org-settings-intro'
import { useOrgScope } from '../org-settings/use-org-scope'
import { PageBody } from '../shell/page-intro'
import { Button } from '../ui/button'
import { ListCard, ListRow } from '../ui/list-card'
import { SectionHeader } from '../ui/section-header'
import { ListCardSkeleton, LoadingRegion } from '../ui/skeletons'
import { Switch } from '../ui/switch'
import { WorkspaceLoadError } from '../workspaces/workspace-load-error'
import { ConnectedModel, ModelRow } from './model-row'
import { OrganizationModelDialog } from './organization-model-dialog'
import { TokensUsed } from './tokens-used'

/** `/{org}/settings/assistant`: the organization's model, and its switch. */
export function OrgAssistantPage({ org }: { org: string }) {
  const scope = useOrgScope(org)
  const canManage = scope?.viewerCan.manageSettings.allowed ?? false
  const admins = useOrgAdmins(org, { enabled: scope !== null && !canManage })

  if (!scope) return null
  return (
    <PageBody>
      <OrgSettingsIntro org={{ slug: org, name: scope.org.name }} section="assistant" />
      {canManage ? (
        <>
          <AssistantSection org={org} orgName={scope.org.name} />
          <TokensUsed org={org} />
        </>
      ) : (
        <NoAccessPanel
          title="You can’t change the Assistant"
          why="Owners and admins choose its model."
          orgName={scope.org.name}
          viewerRole={scope.viewerRole}
          givers={admins.data}
          backHref={orgPath(org)}
        />
      )}
    </PageBody>
  )
}

function AssistantSection({ org, orgName }: { org: string; orgName: string }) {
  const settings = useAssistantSettings(org)

  function handleRetry() {
    void settings.refetch()
  }

  if (settings.isPending) {
    return (
      <LoadingRegion label="Loading the Assistant’s settings">
        <ListCardSkeleton rows={1} trailing={1} />
      </LoadingRegion>
    )
  }
  if (!settings.data) {
    return (
      <WorkspaceLoadError
        what="settings"
        error={settings.error}
        onRetry={handleRetry}
        retrying={settings.isFetching}
      />
    )
  }
  return <LoadedSection org={org} orgName={orgName} settings={settings.data} />
}

interface LoadedSectionProps {
  org: string
  orgName: string
  settings: AssistantSettings
}

function LoadedSection({ org, orgName, settings }: LoadedSectionProps) {
  const setOff = useSetAssistantOff(org)
  const [dialog, setDialog] = useState<{ modelId: string | null } | null>(null)
  const { models, instanceModel } = settings
  const off = setOff.isPending ? setOff.variables : settings.off
  const keyKept = models.some((model) => model.hasKey)

  function handleSwitch(on: boolean) {
    setOff.mutate(!on)
  }

  function handleConnect() {
    setDialog({ modelId: null })
  }

  function handleEdit(modelId: string) {
    setDialog({ modelId })
  }

  function handleClose() {
    setDialog(null)
  }

  return (
    <section aria-labelledby="assistant" className="flex flex-col gap-4">
      <SectionHeader
        id="assistant"
        title="Assistant"
        caption={`For everyone in ${orgName}.`}
        action={<Switch checked={!off} onCheckedChange={handleSwitch} label="Assistant on" />}
      />
      {off ? (
        <ListCard label="Assistant">
          <ListRow
            title="The Assistant is off"
            description={`Nobody in ${orgName} can open it.${keyKept ? ` The ${models.length > 1 ? 'keys are' : 'key is'} kept.` : ''}`}
          />
        </ListCard>
      ) : models.length > 0 ? (
        <>
          <ListCard label="Model providers">
            {models.map((model) => (
              <ProviderRow key={model.id} org={org} model={model} onEdit={handleEdit} />
            ))}
          </ListCard>
          <Button
            type="button"
            size="sm"
            variant="outline"
            className="self-start"
            onClick={handleConnect}
          >
            <Plus aria-hidden="true" />
            Connect another provider
          </Button>
        </>
      ) : (
        <ModelRow
          model={null}
          empty={
            instanceModel
              ? {
                  title: 'Uses the instance’s model',
                  description: 'An instance owner set it up and pays for it.',
                }
              : {
                  title: 'No model connected',
                  description: 'The Assistant needs one to build.',
                }
          }
          action={
            <Button
              type="button"
              size="sm"
              variant={instanceModel ? 'outline' : 'default'}
              onClick={handleConnect}
            >
              {instanceModel ? 'Use your own model' : 'Connect a model'}
            </Button>
          }
        />
      )}
      {dialog && (
        <OrganizationModelDialog org={org} modelId={dialog.modelId} onClose={handleClose} />
      )}
    </section>
  )
}

interface ProviderRowProps extends EditModelButtonProps {
  org: string
}

/** A connected provider, to edit or to turn off. */
function ProviderRow({ org, model, onEdit }: ProviderRowProps) {
  const setOff = useSetModelOff(org)
  const off = setOff.isPending ? setOff.variables.off : model.off

  function handleSwitch(on: boolean) {
    setOff.mutate({ id: model.id, name: model.name, off: !on })
  }

  return (
    <ConnectedModel
      model={model}
      name={model.name}
      off={off}
      action={
        <>
          <EditModelButton model={model} onEdit={onEdit} />
          <Switch checked={!off} onCheckedChange={handleSwitch} label={`Use ${model.name}`} />
        </>
      }
    />
  )
}

interface EditModelButtonProps {
  model: AssistantOwnModel
  onEdit: (id: string) => void
}

function EditModelButton({ model, onEdit }: EditModelButtonProps) {
  function handleClick() {
    onEdit(model.id)
  }

  return (
    <Button
      type="button"
      size="sm"
      variant="outline"
      aria-label={`Edit ${model.name}`}
      onClick={handleClick}
    >
      Edit
    </Button>
  )
}
