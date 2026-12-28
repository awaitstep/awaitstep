import type { ReactNode } from 'react'
import type { AssistantModel } from '@awaitstep/ir'
import { ListCard, ListRow } from '../ui/list-card'

interface ModelRowProps {
  model: AssistantModel | null
  /** When there is no model. */
  empty: { title: string; description: string }
  action: ReactNode
}

/** The model the Assistant answers with, or that there is none. */
export function ModelRow({ model, empty, action }: ModelRowProps) {
  return (
    <ListCard label="Model">
      {model ? (
        <ConnectedModel model={model} action={action} />
      ) : (
        <ListRow title={empty.title} description={empty.description} trailing={action} />
      )}
    </ListCard>
  )
}

/** A connected provider and its models, as a row. */
export function ConnectedModel({
  model,
  off = false,
  action,
}: {
  model: AssistantModel
  off?: boolean
  action: ReactNode
}) {
  return (
    <ListRow
      title={model.providerName}
      muted={off}
      description={off ? 'Off. The key and models are kept.' : model.models.join(', ')}
      trailing={action}
    />
  )
}
