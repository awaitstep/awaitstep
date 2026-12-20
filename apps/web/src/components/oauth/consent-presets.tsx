import { useId } from 'react'
import type { KeyAction, KeyPermissions, KeyResource } from '../../types/dashboard/api-keys'
import { RadioCardGroup, type RadioCardOption } from '../ui/choice-card'
import { countGrants, toggleGrant } from '../keys/parts/key-permissions'
import { PermissionTable } from '../keys/parts/permission-grid'
import {
  PRESET_TITLE,
  isCapped,
  presetChoices,
  presetDescription,
  type PresetChoice,
} from './consent-choice'
import type { ConsentPlace } from './grant-request'

interface ConsentPresetsProps {
  place: ConsentPlace
  choice: PresetChoice
  onChoice: (choice: PresetChoice) => void
  /** The ticks under Custom, already capped at the person's role. */
  custom: KeyPermissions
  onCustom: (next: KeyPermissions) => void
}

/**
 * "What it may do": Read only, Deploy & run, Full access or Custom, each as
 * far as the person's role reaches. Custom opens the grid, with the cells
 * above their role shown but not tickable.
 */
export function ConsentPresets({ place, choice, onChoice, custom, onCustom }: ConsentPresetsProps) {
  const tableId = useId()
  const capped = isCapped(place)
  const customCount = choice === 'custom' ? countGrants(place.level, custom) : null
  const options: RadioCardOption<PresetChoice>[] = presetChoices(place).map((value) => ({
    value,
    title: PRESET_TITLE[value],
    description: presetDescription(value, place.level, capped, customCount),
  }))

  function handleToggle(resource: KeyResource, action: KeyAction) {
    onCustom(toggleGrant(place.level, custom, resource, action))
  }
  const grid = choice === 'custom' && (
    <div className="overflow-x-auto rounded border border-border">
      <span id={tableId} className="sr-only">
        Permissions
      </span>
      <PermissionTable
        labelledBy={tableId}
        level={place.level}
        value={custom}
        onToggle={handleToggle}
        ceiling={capped ? place.ceiling : undefined}
        compact
      />
    </div>
  )

  return (
    <div className="flex flex-col gap-2">
      <RadioCardGroup
        legend="What it may do"
        value={choice}
        onChange={onChoice}
        options={options}
      />
      {grid}
      {capped && (
        <p className="text-xs leading-relaxed text-muted-foreground">
          Capped at what you can do as an Editor. Changing variables and settings stays with admins.
        </p>
      )}
    </div>
  )
}
