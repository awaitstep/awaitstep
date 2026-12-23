import { useNodeRegistry } from '../../contexts/node-registry-context'
import { getNodeVisuals } from '../../lib/node-icon-map'
import type { PlacementChoice } from '../../lib/ide/step-placements'
import type { FlowSide } from '../../lib/ide/step-flow-choices'
import { Button } from '../ui/button'
import { FieldGroup } from '../ui/form-field'
import { Select } from '../ui/select'

interface StepFlowFastProps {
  side: FlowSide
  fastChoice: PlacementChoice | undefined
  fastChoices: readonly PlacementChoice[]
  onSideChange: (side: FlowSide) => void
  onAnchorChange: (choice: PlacementChoice) => void
  /** Left out when the map has no place this form doesn't. */
  onOpenMap?: () => void
  /** A place picked on the map, in words; it stands in for After/Before. */
  place?: string
  /** What is added: a step's name, or the picked custom node's fields. */
  nodeForm: React.ReactNode
  /** A new step's settings, last (Inline). */
  stepOptions?: React.ReactNode
}

const SIDE_OPTIONS = [
  { value: 'after', label: 'After' },
  { value: 'before', label: 'Before' },
]

/** The quick path: what to add, and "After [step]" on one line. Branches live on the map. */
export function StepFlowFast({
  side,
  fastChoice,
  fastChoices,
  onSideChange,
  onAnchorChange,
  onOpenMap,
  place,
  nodeForm,
  stepOptions,
}: StepFlowFastProps) {
  const { registry } = useNodeRegistry()

  function iconOf(choice: PlacementChoice) {
    return getNodeVisuals(choice.nodeType ?? 'step', registry.get(choice.nodeType ?? 'step')?.icon)
      .icon
  }

  function handleSideChange(value: string) {
    onSideChange(value as FlowSide)
  }

  function handleValueChange(value: string) {
    const choice = fastChoices.find((candidate) => candidate.nodeId === value)
    if (choice) onAnchorChange(choice)
  }

  return (
    <div className="flex flex-col gap-5 px-5 py-5">
      {nodeForm}

      <FieldGroup legend="Where">
        {place !== undefined ? (
          <div className="flex h-10 items-center gap-2 rounded-md border border-input pl-3 pr-1">
            <p className="min-w-0 flex-1 truncate text-sm text-foreground" title={place}>
              {place}
            </p>
            {onOpenMap && (
              <Button type="button" variant="ghost" size="sm" onClick={onOpenMap}>
                Change
              </Button>
            )}
          </div>
        ) : (
          <>
            <div className="flex items-center gap-2">
              <Select
                aria-label="After or before"
                value={side}
                onValueChange={handleSideChange}
                options={SIDE_OPTIONS}
                className="w-28 shrink-0"
              />
              {fastChoice !== undefined ? (
                <Select
                  id="step-anchor"
                  aria-label="Which step"
                  value={fastChoice.nodeId ?? ''}
                  onValueChange={handleValueChange}
                  options={fastChoices.map((choice) => ({
                    value: choice.nodeId ?? '',
                    label: choice.nodeName ?? choice.label,
                    icon: iconOf(choice),
                  }))}
                  className="min-w-0 flex-1"
                />
              ) : (
                <p className="min-w-0 flex-1 text-xs text-muted-foreground">
                  No step to place it by.
                </p>
              )}
            </div>
            {onOpenMap && (
              <Button
                type="button"
                variant="link"
                onClick={onOpenMap}
                className="h-auto w-fit p-0 text-xs text-primary-ink"
              >
                Put it in a branch
              </Button>
            )}
          </>
        )}
      </FieldGroup>

      {stepOptions}
    </div>
  )
}
