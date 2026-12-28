import { useState } from 'react'
import { ModelDialog } from '../../components/assistant/model-dialog'
import { ModelRow } from '../../components/assistant/model-row'
import { PageBody } from '../../components/shell/page-intro'
import { Button } from '../../components/ui/button'
import { SectionHeader } from '../../components/ui/section-header'
import { ListCardSkeleton, LoadingRegion } from '../../components/ui/skeletons'
import { WorkspaceLoadError } from '../../components/workspaces/workspace-load-error'
import { Switch } from '../../components/ui/switch'
import { useAssistantModel, useSetOnlyModelOff } from '../../data/dashboard/assistant-settings'
import { INSTANCE_MODEL } from '../data'
import { InstanceHeader } from './instance-header'

/** `/instance/assistant`: the model for every organization that connects none of its own. */
export function InstanceAssistantPage() {
  const model = useAssistantModel(INSTANCE_MODEL)
  const setOff = useSetOnlyModelOff(INSTANCE_MODEL)
  const [editing, setEditing] = useState(false)
  const off = setOff.isPending ? setOff.variables.off : (model.data?.off ?? false)

  function handleRetry() {
    void model.refetch()
  }

  function handleEdit() {
    setEditing(true)
  }

  function handleSwitch(on: boolean) {
    if (model.data) setOff.mutate({ name: model.data.providerName, off: !on })
  }

  return (
    <PageBody>
      <InstanceHeader page="assistant" />
      {model.isPending ? (
        <LoadingRegion label="Loading the model">
          <ListCardSkeleton rows={1} trailing={1} />
        </LoadingRegion>
      ) : model.data === undefined ? (
        <WorkspaceLoadError
          what="model"
          error={model.error}
          onRetry={handleRetry}
          retrying={model.isFetching}
        />
      ) : (
        <section aria-labelledby="assistant" className="flex flex-col gap-4">
          <SectionHeader
            id="assistant"
            title="Assistant"
            caption="Organizations use this model until they connect their own."
          />
          <ModelRow
            model={model.data}
            off={off}
            empty={{
              title: 'No model connected',
              description: 'Each organization connects its own.',
            }}
            action={
              <>
                <Button
                  type="button"
                  size="sm"
                  variant={model.data ? 'outline' : 'default'}
                  onClick={handleEdit}
                >
                  {model.data ? 'Edit' : 'Connect a model'}
                </Button>
                {model.data && (
                  <Switch
                    checked={!off}
                    onCheckedChange={handleSwitch}
                    label={`Use ${model.data.providerName}`}
                  />
                )}
              </>
            }
          />
          {editing && (
            <ModelDialog
              home={INSTANCE_MODEL}
              model={model.data}
              submitLabel="Test and save"
              onceRemoved="Organizations without their own model can’t use the Assistant until you connect one."
              onClose={() => setEditing(false)}
            />
          )}
        </section>
      )}
    </PageBody>
  )
}
