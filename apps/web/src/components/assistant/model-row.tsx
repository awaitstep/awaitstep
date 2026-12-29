import type { ReactNode } from 'react'
import type { AssistantModel } from '@awaitstep/ir'
import { Badge } from '../ui/badge'
import { ListCard, ListRow } from '../ui/list-card'

interface ModelRowProps {
  model: AssistantModel | null
  /** Connected, but turned off. */
  off?: boolean
  /** When there is no model. */
  empty: { title: string; description: string }
  action: ReactNode
}

/** The model the Assistant answers with, or that there is none. */
export function ModelRow({ model, off, empty, action }: ModelRowProps) {
  return (
    <ListCard label="Model">
      {model ? (
        <ConnectedModel model={model} off={off} action={action} />
      ) : (
        <ListRow title={empty.title} description={empty.description} trailing={action} />
      )}
    </ListCard>
  )
}

/** A connected provider and its models, as a row. */
export function ConnectedModel({
  model,
  name = model.providerName,
  off = false,
  action,
}: {
  model: AssistantModel
  /** What it is called, where there can be several. */
  name?: string
  off?: boolean
  action: ReactNode
}) {
  return (
    <ListRow
      title={name}
      badge={name !== model.providerName && <Badge>{model.providerName}</Badge>}
      muted={off}
      description={off ? 'Off. The key and models are kept.' : model.models.join(', ')}
      trailing={action}
    />
  )
}
