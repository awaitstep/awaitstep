import { useMemo, type ReactNode } from 'react'
import { Play, Plus } from 'lucide-react'
import type { StepPlacement } from '@awaitstep/codegen'
import type { WorkflowNode } from '@awaitstep/ir'
import { useNodeRegistry } from '../../contexts/node-registry-context'
import { getNodeVisuals } from '../../lib/node-icon-map'
import {
  mapKey,
  mapRails,
  placeLabel,
  placementMap,
  type MapRails,
  type PlacementMapLine,
} from '../../lib/ide/placement-map'
import type { PlacementChoice } from '../../lib/ide/step-placements'
import { choiceKey } from '../../lib/ide/step-flow-choices'
import type { StepRow } from '../../lib/ide/step-order'
import { cn } from '../../lib/utils'
import { Button } from '../ui/button'
import type { StepSyncEdge } from './step-sync-context'

interface StepFlowMapProps {
  rows: readonly StepRow[]
  nodes: ReadonlyMap<string, WorkflowNode>
  edges: readonly StepSyncEdge[]
  entryNodeId: string | null
  reachable: ReadonlySet<string>
  name: string
  choices: readonly PlacementChoice[]
  placement: StepPlacement | null
  onSelect: (placement: StepPlacement) => void
}

/** The map opens at the place chosen so far, with the keyboard on it. */
function startAtChosen(element: HTMLElement | null) {
  element?.scrollIntoView?.({ block: 'center' })
  element?.focus({ preventScroll: true })
}

/** The flow's line down one column, broken by what sits on it. */
function Rail({ above, below, children }: { above: boolean; below: boolean; children: ReactNode }) {
  return (
    <span aria-hidden className="flex w-6 shrink-0 flex-col items-center self-stretch">
      <span className={cn('w-px flex-1', above && 'bg-muted-foreground/30')} />
      {children}
      <span className={cn('w-px flex-1', below && 'bg-muted-foreground/30')} />
    </span>
  )
}

/** The lines of the blocks a row is inside; a branch's name turns off the last one. */
function OuterRails({ through, branch }: { through: readonly boolean[]; branch: boolean }) {
  return through.map((goesOn, depth) => {
    const turnsOff = branch && depth === through.length - 1
    return (
      <span key={depth} aria-hidden className="relative w-6 shrink-0 self-stretch">
        {(goesOn || turnsOff) && (
          <span
            className={cn(
              'absolute left-1/2 top-0 w-px -translate-x-1/2 bg-muted-foreground/30',
              goesOn ? 'bottom-0' : 'h-1/2',
            )}
          />
        )}
        {turnsOff && (
          <span className="absolute left-1/2 right-0 top-1/2 h-px bg-muted-foreground/30" />
        )}
      </span>
    )
  })
}

interface StepLineProps {
  rails: Pick<MapRails, 'above' | 'below'>
  icon: ReactNode
  accent: string
  name: string
  note?: string
  /** Drawn a second time, for a path that shares it. */
  faded?: boolean
}

function StepLine({ rails, icon, accent, name, note, faded = false }: StepLineProps) {
  return (
    <div className="flex h-9 min-w-0 flex-1 items-center gap-2.5">
      <Rail above={rails.above} below={rails.below}>
        <span
          className={cn(
            'flex h-6 w-6 shrink-0 items-center justify-center rounded-md',
            accent,
            faded && 'opacity-50',
          )}
        >
          {icon}
        </span>
      </Rail>
      <span
        className={cn(
          'min-w-0 truncate text-sm',
          faded ? 'text-muted-foreground' : 'text-foreground',
        )}
      >
        {name}
      </span>
      {note && <span className="shrink-0 text-xs text-muted-foreground">{note}</span>}
    </div>
  )
}

interface PlaceLineProps {
  rails: Pick<MapRails, 'above' | 'below'>
  /** Where this is, for someone who can't see the rows around it. */
  place: string
  onClick: () => void
}

function SlotLine({ rails, place, onClick }: PlaceLineProps) {
  return (
    <Button
      type="button"
      variant="ghost"
      onClick={onClick}
      aria-label={`Add here: ${place}`}
      className="group h-7 min-w-0 flex-1 justify-start gap-2.5 rounded-md p-0 text-xs font-normal text-muted-foreground hover:bg-primary-ink/10 hover:text-primary-ink focus-visible:text-primary-ink"
    >
      <Rail above={rails.above} below={rails.below}>
        <span className="flex h-4 w-4 shrink-0 items-center justify-center rounded-full border border-muted-foreground/40 group-hover:border-primary-ink group-focus-visible:border-primary-ink">
          <Plus className="!size-2.5" />
        </span>
      </Rail>
      Add here
    </Button>
  )
}

/** The place chosen so far: picking it again keeps it. */
function ChosenLine({
  rails,
  place,
  onClick,
  icon,
  name,
}: PlaceLineProps & { icon: ReactNode; name: string }) {
  return (
    <Button
      ref={startAtChosen}
      type="button"
      variant="ghost"
      onClick={onClick}
      aria-label={`${name} goes here: ${place}`}
      className="group h-11 min-w-0 flex-1 justify-start gap-2.5 rounded-md p-0 text-sm font-normal text-primary-ink hover:bg-transparent hover:text-primary-ink focus-visible:ring-0 focus-visible:ring-offset-0 [&_svg]:!size-3"
    >
      <Rail above={rails.above} below={rails.below}>
        <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md bg-primary-ink/15">
          {icon}
        </span>
      </Rail>
      <span className="flex h-8 min-w-0 flex-1 items-center rounded-md border border-dashed border-primary-ink/70 bg-primary-ink/10 px-3 group-hover:border-solid group-focus-visible:border-solid group-focus-visible:border-primary-ink">
        <span className="truncate">{name}</span>
      </span>
    </Button>
  )
}

/**
 * The workflow as one path from top to bottom, with "Add here" at every place
 * the new step can go. Picking one is all it does.
 */
export function StepFlowMap({
  rows,
  nodes,
  edges,
  entryNodeId,
  reachable,
  name,
  choices,
  placement,
  onSelect,
}: StepFlowMapProps) {
  const { registry } = useNodeRegistry()
  const lines = useMemo(() => placementMap(rows, edges, choices), [rows, edges, choices])
  const rails = useMemo(() => mapRails(lines), [lines])
  const activeKey = placement === null ? null : mapKey(placement, choices)

  function visualsOf(type: string) {
    return getNodeVisuals(type, registry.get(type)?.icon)
  }

  function draw(line: PlacementMapLine, rail: MapRails): ReactNode {
    if (line.type === 'arm') {
      return (
        <span className="flex h-8 min-w-0 items-center pl-1.5 font-mono text-xs text-muted-foreground">
          <span className="truncate">{line.label}</span>
        </span>
      )
    }
    if (line.type === 'slot') {
      const { choice } = line
      const place = placeLabel(choice, edges, nodes)
      const handleClick = () => onSelect(choice.placement)
      if (choiceKey(choice) !== activeKey) {
        return <SlotLine rails={rail} place={place} onClick={handleClick} />
      }
      return (
        <ChosenLine
          rails={rail}
          place={place}
          onClick={handleClick}
          icon={visualsOf('step').icon}
          name={name.trim() || 'New step'}
        />
      )
    }
    const node = nodes.get(line.type === 'step' ? line.row.nodeId : line.nodeId)
    if (!node) return null
    const connected = entryNodeId === null || reachable.has(node.id)
    const { icon, accent } = visualsOf(node.type)
    let note: string | undefined
    if (line.type === 'shared') note = 'shared'
    else if (!connected) note = 'Not connected'
    return (
      <StepLine
        rails={rail}
        icon={icon}
        accent={accent}
        name={node.name}
        note={note}
        faded={line.type === 'shared'}
      />
    )
  }

  return (
    <div>
      <StepLine
        rails={{ above: false, below: lines.length > 0 }}
        icon={<Play className="size-3.5" />}
        accent="bg-muted text-muted-foreground"
        name="Start"
      />
      {lines.map((line, at) => (
        <div key={lineKey(line)} className="flex">
          <OuterRails through={rails[at]!.through} branch={line.type === 'arm'} />
          {draw(line, rails[at]!)}
        </div>
      ))}
    </div>
  )
}

function lineKey(line: PlacementMapLine): string {
  if (line.type === 'step') return `step-${line.row.nodeId}`
  if (line.type === 'slot') return `slot-${choiceKey(line.choice)}`
  return `${line.type}-${line.key}`
}
