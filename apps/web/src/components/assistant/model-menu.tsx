import { useState } from 'react'
import { Check, ChevronDown, Plus } from 'lucide-react'
import type { AssistantModelChoice, AssistantStatus } from '@awaitstep/ir'
import { useModelPickStore, usePickedModel } from '../../stores/model-pick-store'
import { Button } from '../ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '../ui/dropdown-menu'
import { OrganizationModelDialog } from './organization-model-dialog'

/** Whether the viewer has something to choose or connect there. */
export function showsModelMenu({ models, providersOff, canManage }: AssistantStatus): boolean {
  if (providersOff) return false
  return canManage || models.length > 1
}

interface ModelMenuProps {
  org: string
  status: AssistantStatus
}

/** The model that answers, in the message box: pick another, or connect a provider. */
export function ModelMenu({ org, status }: ModelMenuProps) {
  const { models, canManage } = status
  const picked = usePickedModel(org, status)
  const [connecting, setConnecting] = useState(false)

  function handleConnect() {
    setConnecting(true)
  }

  function handleClose() {
    setConnecting(false)
  }

  return (
    <>
      {picked ? (
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              aria-label={`Model: ${picked.model}`}
              className="min-w-0 gap-1.5 px-2 font-normal text-muted-foreground"
            >
              <span className="truncate">{picked.model}</span>
              <ChevronDown className="size-3.5 shrink-0" aria-hidden="true" />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent
            side="top"
            align="start"
            aria-label="Model"
            className="w-72 max-w-[calc(100vw-2rem)]"
          >
            <div className="max-h-80 overflow-y-auto">
              {byProvider(models).map((group) => (
                <DropdownMenuGroup key={group.id ?? 'instance'} aria-label={group.provider}>
                  <DropdownMenuLabel className="truncate">{group.provider}</DropdownMenuLabel>
                  {group.models.map((choice) => (
                    <ModelItem
                      key={choice.model}
                      org={org}
                      choice={choice}
                      picked={choice === picked}
                    />
                  ))}
                </DropdownMenuGroup>
              ))}
            </div>
            {canManage && (
              <>
                <DropdownMenuSeparator />
                <DropdownMenuItem onSelect={handleConnect}>
                  <Plus className="size-4" aria-hidden="true" />
                  Connect another provider
                </DropdownMenuItem>
              </>
            )}
          </DropdownMenuContent>
        </DropdownMenu>
      ) : (
        <Button
          type="button"
          variant="ghost"
          size="sm"
          onClick={handleConnect}
          className="min-w-0 px-2 font-normal"
        >
          Connect a model
        </Button>
      )}
      {connecting && <OrganizationModelDialog org={org} modelId={null} onClose={handleClose} />}
    </>
  )
}

interface ProviderModels {
  id: string | null
  provider: string
  models: AssistantModelChoice[]
}

/** The models under the provider each is at, in the order they came. */
function byProvider(models: AssistantModelChoice[]): ProviderModels[] {
  const groups: ProviderModels[] = []
  for (const model of models) {
    const group = groups.find(({ id }) => id === model.id)
    if (group) group.models.push(model)
    else groups.push({ id: model.id, provider: model.provider, models: [model] })
  }
  return groups
}

interface ModelItemProps {
  org: string
  choice: AssistantModelChoice
  picked: boolean
}

function ModelItem({ org, choice: { id, model }, picked }: ModelItemProps) {
  function handlePick() {
    if (model) useModelPickStore.getState().pick(org, { id, model })
  }

  return (
    <DropdownMenuItem role="menuitemradio" aria-checked={picked} onSelect={handlePick}>
      <span className="min-w-0 flex-1 truncate text-foreground">{model}</span>
      {picked && <Check className="size-4 shrink-0 text-primary-ink" aria-hidden="true" />}
    </DropdownMenuItem>
  )
}
