import type { OutputField, WorkflowNode } from '@awaitstep/ir'
import { FormField } from '../../ui/form-field'
import { Select } from '../../ui/select'
import { cn } from '../../../lib/utils'
import { usePanelEdges } from './panel-context'
import { NameField, ValueList } from './output-parts'

const NONE = '__none__'

/** Each path's dot colour, in order, so a path keeps its colour across both tabs. */
const PATH_DOTS = ['bg-status-error', 'bg-status-warning', 'bg-status-info', 'bg-status-success']

export function pathDot(index: number): string {
  return PATH_DOTS[index % PATH_DOTS.length]!
}

function targetSelectOptions(targets: { value: string; label: string }[]) {
  return [{ value: NONE, label: 'Not connected' }, ...targets]
}

interface PathRowProps {
  /** The connection's label on the graph. */
  edgeLabel: string
  /** What the row says, when it differs from the label ("Arrives" for onEvent). */
  title?: string
  dot: string
  /** Also written when the target changes (a wait's `onEventNode`). */
  onTargetChange?: (target: string) => void
  /** The target saved on the node, shown while no connection carries the label. */
  fallbackTarget?: string
}

/** One path out of a block: its name, and the node it goes to (48a "path"). */
export function PathRow({ edgeLabel, title, dot, onTargetChange, fallbackTarget }: PathRowProps) {
  const { targetOptions, targetOf, setTarget } = usePanelEdges()
  const name = title ?? edgeLabel

  function handleChange(value: string) {
    const target = value === NONE ? '' : value
    setTarget(edgeLabel, target)
    onTargetChange?.(target)
  }

  return (
    <div className="flex items-center gap-2 rounded-lg border border-border bg-background py-2.5 pl-3 pr-2.5">
      <span aria-hidden="true" className={cn('size-2 shrink-0 rounded-[2px]', dot)} />
      <span className="truncate font-mono text-xs font-semibold text-foreground">{name}</span>
      <span className="flex-1" />
      <span className="shrink-0 text-xs text-muted-foreground">Goes to</span>
      <Select
        aria-label={`${name} goes to`}
        value={targetOf(edgeLabel) || fallbackTarget || NONE}
        onValueChange={handleChange}
        options={targetSelectOptions(targetOptions)}
        className="h-8 w-40 font-mono text-xs"
      />
    </div>
  )
}

/** The block's way on: the node that runs once its paths are done. */
export function ThenField({ label, hint }: { label: string; hint?: string }) {
  const { targetOptions, targetOf, setTarget } = usePanelEdges()

  function handleChange(value: string) {
    setTarget('then', value === NONE ? '' : value)
  }

  return (
    <FormField label={label} hint={hint} optional>
      <Select
        value={targetOf('then') || NONE}
        onValueChange={handleChange}
        options={targetSelectOptions(targetOptions)}
        className="w-full font-mono"
      />
    </FormField>
  )
}

interface WaitPathsProps {
  node: WorkflowNode
  varName: string
  outputSchema: Record<string, OutputField>
  onChange: (fieldId: string, value: unknown) => void
}

/** A wait's paths (48l): where it goes when the event arrives or times out, then what it gives back. */
export function WaitPaths({ node, varName, outputSchema, onChange }: WaitPathsProps) {
  function handleEventTarget(target: string) {
    onChange('onEventNode', target || undefined)
  }

  function handleTimeoutTarget(target: string) {
    onChange('onTimeoutNode', target || undefined)
  }

  return (
    <>
      <PathRow
        edgeLabel="onEvent"
        title="Arrives"
        dot={pathDot(3)}
        onTargetChange={handleEventTarget}
        fallbackTarget={String(node.data.onEventNode ?? '')}
      />
      <PathRow
        edgeLabel="onTimeout"
        title="Times out"
        dot={pathDot(1)}
        onTargetChange={handleTimeoutTarget}
        fallbackTarget={String(node.data.onTimeoutNode ?? '')}
      />
      <ThenField label="After either" />
      <NameField name={`${varName}.payload`} />
      <ValueList title="The event gives back" fields={outputSchema} />
    </>
  )
}

/** A loop's paths: its body, then what runs after the loop. */
export function LoopPaths({ loopType }: { loopType: string }) {
  return (
    <>
      <PathRow edgeLabel="body" title="Each time" dot={pathDot(2)} />
      <ThenField
        label="After the loop"
        hint={loopType === 'while' ? 'A Break inside the body ends the loop early.' : undefined}
      />
    </>
  )
}

/** A try/catch's paths: what it tries, what runs on an error, what always runs. */
export function TryCatchPaths() {
  return (
    <>
      <p className="text-xs text-muted-foreground">The catch path gets the error as err.</p>
      <PathRow edgeLabel="try" title="Try" dot={pathDot(3)} />
      <PathRow edgeLabel="catch" title="On error" dot={pathDot(0)} />
      <PathRow edgeLabel="finally" title="Always" dot={pathDot(2)} />
      <ThenField label="After the paths" />
    </>
  )
}

/** A parallel block: its arms are its connections; the way on is picked here. */
export function ParallelPaths() {
  return (
    <>
      <p className="text-xs text-muted-foreground">
        Connect several nodes to its output to run them at the same time.
      </p>
      <ThenField label="After the paths" hint="Runs once every path is done." />
    </>
  )
}
