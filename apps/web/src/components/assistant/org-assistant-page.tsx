import { useState } from 'react'
import type { AssistantSettings } from '@awaitstep/ir'
import { useAssistantSettings, useSetAssistantOff } from '../../data/dashboard/assistant-settings'
import { useOrgAdmins } from '../../data/dashboard/pickers'
import { organizationModel } from '../../lib/assistant/model-home'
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
import { ModelDialog } from './model-dialog'
import { ModelRow } from './model-row'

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
        <AssistantSection org={org} orgName={scope.org.name} />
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
  const [editing, setEditing] = useState(false)
  const { model, instanceModel } = settings
  const off = setOff.isPending ? setOff.variables : settings.off

  function handleSwitch(on: boolean) {
    setOff.mutate(!on)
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
            description={`Nobody in ${orgName} can open it.${model?.hasKey ? ' The key is kept.' : ''}`}
          />
        </ListCard>
      ) : (
        <ModelRow
          model={model}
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
              variant={model || instanceModel ? 'outline' : 'default'}
              onClick={() => setEditing(true)}
            >
              {model ? 'Edit' : instanceModel ? 'Use your own model' : 'Connect a model'}
            </Button>
          }
        />
      )}
      {editing && (
        <ModelDialog
          home={organizationModel(org)}
          model={model}
          submitLabel="Test and save"
          onceRemoved={
            instanceModel
              ? 'The Assistant uses the instance’s model from then on.'
              : 'The Assistant can’t answer until a model is connected.'
          }
          onClose={() => setEditing(false)}
        />
      )}
    </section>
  )
}
