import { useAssistantSettings } from '../../data/dashboard/assistant-settings'
import { organizationModel } from '../../lib/assistant/model-home'
import { ModelDialog, UnreadyModelDialog } from './model-dialog'

interface OrganizationModelDialogProps {
  org: string
  onClose: () => void
}

/** The organization's model, wherever it is opened from: connect one, or edit the one it has. */
export function OrganizationModelDialog({ org, onClose }: OrganizationModelDialogProps) {
  const settings = useAssistantSettings(org)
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
  return (
    <ModelDialog
      home={organizationModel(org)}
      model={settings.data.model}
      submitLabel="Test and save"
      onceRemoved={
        settings.data.instanceModel
          ? 'The Assistant uses the instance’s model from then on.'
          : 'The Assistant can’t answer until a model is connected.'
      }
      onClose={onClose}
    />
  )
}
