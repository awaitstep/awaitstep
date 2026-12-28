import { useState } from 'react'
import { ModelDialog } from '../../components/assistant/model-dialog'
import { ModelRow } from '../../components/assistant/model-row'
import { PageBody } from '../../components/shell/page-intro'
import { Button } from '../../components/ui/button'
import { SectionHeader } from '../../components/ui/section-header'
import { ListCardSkeleton, LoadingRegion } from '../../components/ui/skeletons'
import { WorkspaceLoadError } from '../../components/workspaces/workspace-load-error'
import { useAssistantModel } from '../../data/dashboard/assistant-settings'
import { INSTANCE_MODEL } from '../data'
import { InstanceHeader } from './instance-header'

/** `/instance/assistant`: the model for every organization that connects none of its own. */
export function InstanceAssistantPage() {
  const model = useAssistantModel(INSTANCE_MODEL)
  const [editing, setEditing] = useState(false)

  function handleRetry() {
    void model.refetch()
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
            empty={{
              title: 'No model connected',
              description: 'Each organization connects its own.',
            }}
            action={
              <Button
                type="button"
                size="sm"
                variant={model.data ? 'outline' : 'default'}
                onClick={() => setEditing(true)}
              >
                {model.data ? 'Edit' : 'Connect a model'}
              </Button>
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
