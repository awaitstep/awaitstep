import type { ReactNode } from 'react'
import { format } from 'date-fns'
import type { AssistantModel } from '@awaitstep/ir'
import { ListCard, ListRow } from '../ui/list-card'

/** What a model's row says under its name: where it is, and whose key it uses. */
function byline(model: AssistantModel): string {
  if (model.address) return model.address
  const by = model.keySetByName ? ` by ${model.keySetByName}` : ''
  const on = model.keySetAt ? ` on ${format(new Date(model.keySetAt), 'd MMMM')}` : ''
  return `Key added${by}${on}`
}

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
      <ListRow
        title={model ? `${model.providerName}, ${model.model}` : empty.title}
        description={model ? byline(model) : empty.description}
        trailing={action}
      />
    </ListCard>
  )
}
