import { useAssistantSettings } from '../../data/dashboard/assistant-settings'
import { organizationModel } from '../../lib/assistant/model-home'
import { useModelPickStore } from '../../stores/model-pick-store'
import { ModelDialog, UnreadyModelDialog } from './model-dialog'

interface OrganizationModelDialogProps {
  org: string
  /** The one to edit; null connects one. */
  modelId: string | null
  onClose: () => void
}

/** One of the organization's models, wherever it is opened from. One just connected answers from then on. */
export function OrganizationModelDialog({ org, modelId, onClose }: OrganizationModelDialogProps) {
  const settings = useAssistantSettings(org)

  function handleSaved(id?: string) {
    if (id) useModelPickStore.getState().pick(org, { id })
  }

  if (!settings.data) {
    return (
      <UnreadyModelDialog
        title="Assistant"
        error={settings.error}
        failure="Couldn’t load the model."
        onClose={onClose}
      />
    )
  }
  const { models, instanceModel } = settings.data
  const model = models.find(({ id }) => id === modelId) ?? null
  const others = models.filter((other) => other !== model)
  return (
    <ModelDialog
      home={organizationModel(org)}
      model={model}
      others={others.map(({ provider }) => provider)}
      submitLabel="Test and save"
      onceRemoved={
        others.length > 0
          ? 'Your other providers stay connected.'
          : instanceModel
            ? 'The Assistant uses the instance’s model from then on.'
            : 'The Assistant can’t answer until a model is connected.'
      }
      onSaved={handleSaved}
      onClose={onClose}
    />
  )
}
