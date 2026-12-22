import { useCallback, useEffect, useMemo, useRef, type MouseEvent, type ReactNode } from 'react'
import { Download, FileKey, PanelLeft, Plus } from 'lucide-react'
import { useNodeRegistry } from '../../contexts/node-registry-context'
import { useScrollEdges } from '../../hooks/use-scroll-edges'
import { useWindowedRows, windowedRowStyle } from '../../hooks/use-windowed-rows'
import { IDE_SHORTCUTS, formatShortcut } from '../../lib/ide/shortcuts'
import { escapeCss } from '../../lib/ide/css-escape'
import { selectStep } from '../../lib/ide/step-actions'
import { highlightFor } from '../../lib/ide/step-map'
import { markedFileOf } from '../../lib/ide/tabs'
import { TRIGGER_VISUALS, getNodeVisuals } from '../../lib/node-icon-map'
import { isMacPlatform } from '../../lib/platform'
import { cn } from '../../lib/utils'
import { useIdeLayoutStore } from '../../stores/ide-layout-store'
import { useIdeStepsStore } from '../../stores/ide-steps-store'
import { useIdeStore } from '../../stores/ide-store'
import { useWorkflowStore } from '../../stores/workflow-store'
import { Button } from '../ui/button'
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '../ui/tooltip'
import { VARIABLES_BUTTON, type SideBarTools } from './side-bar-tools'
import { useStepSync } from './step-sync-context'

const STEP_HEIGHT = 40

interface SideBarStripProps {
  tools: SideBarTools
  canEdit: boolean
}

/** The side bar folded to icons: every step, Add step, Variables and Export stay one click away. */
export function SideBarStrip({ tools, canEdit }: SideBarStripProps) {
  const { map, rows, nodes, hasVersion } = useStepSync()
  const { registry } = useNodeRegistry()
  const trigger = useWorkflowStore((s) => s.trigger)
  const activePath = useIdeStore((s) => s.activePath)
  const selectedNodeId = useIdeStore((s) => s.selectedNodeId)
  const toggleExplorer = useIdeLayoutStore((s) => s.toggleExplorer)
  const isMac = isMacPlatform()
  const activeIds = useMemo(
    () => new Set(highlightFor(map, markedFileOf(activePath)).primary),
    [map, activePath],
  )
  const listRef = useRef<HTMLDivElement | null>(null)
  const [edgesRef, edges] = useScrollEdges()
  const setList = useCallback(
    (element: HTMLDivElement | null) => {
      listRef.current = element
      edgesRef(element)
    },
    [edgesRef],
  )
  const keys = useMemo(() => rows.map((row) => row.nodeId), [rows])
  const windowed = useWindowedRows({ keys, scrollRef: listRef, rowHeight: STEP_HEIGHT })
  const { reveal } = windowed
  const currentId = rows.find((row) => activeIds.has(row.nodeId))?.nodeId ?? selectedNodeId

  // Scrolling is a DOM side effect: the open step comes into view, wherever it was opened from.
  useEffect(() => {
    if (currentId === null) return
    reveal(currentId, () => {
      const step = `[data-strip-step="${escapeCss(currentId)}"]`
      listRef.current?.querySelector(step)?.scrollIntoView({ block: 'nearest' })
    })
  }, [currentId, reveal])

  function handleTrigger(event: MouseEvent<HTMLButtonElement>) {
    useIdeStore.getState().toggleTriggerSettings(event.currentTarget, 'right')
  }

  function handlePick(nodeId: string) {
    selectStep(map, nodeId, 'stay')
  }

  // The dialog belongs to the Steps view, so adding opens the side bar on it.
  function handleAdd() {
    useIdeLayoutStore.getState().showSideBar('steps')
    useIdeStepsStore.getState().openPicker()
  }

  return (
    <TooltipProvider delayDuration={150}>
      <div
        role="toolbar"
        aria-label="Side bar"
        aria-orientation="vertical"
        className="flex w-12 shrink-0 flex-col items-center border-r border-border bg-card"
      >
        <div className="flex h-11 w-full shrink-0 items-center justify-center border-b border-border">
          <StripButton
            label="Open side bar"
            tip={`Open side bar (${formatShortcut(IDE_SHORTCUTS.toggleExplorer, isMac)})`}
            onClick={toggleExplorer}
          >
            <PanelLeft />
          </StripButton>
        </div>
        {trigger && (
          <div className="pt-1.5">
            <StripButton label="Trigger" onClick={handleTrigger}>
              <StepIcon accent={TRIGGER_VISUALS.accent}>{TRIGGER_VISUALS.icon}</StepIcon>
            </StripButton>
          </div>
        )}
        <div
          ref={setList}
          className={cn(
            // A step scrolled to stops clear of the fade.
            'min-h-0 w-full shrink scroll-py-8 overflow-y-auto overflow-x-hidden [scrollbar-width:none]',
            // Each edge fades while there is more past it.
            edges.above && edges.below
              ? '[mask-image:linear-gradient(transparent,black_32px,black_calc(100%-32px),transparent)]'
              : edges.above
                ? '[mask-image:linear-gradient(transparent,black_32px)]'
                : edges.below && '[mask-image:linear-gradient(black_calc(100%-32px),transparent)]',
          )}
        >
          <div className="relative w-full" style={{ height: windowed.totalSize }}>
            {windowed.items.map((item) => {
              const row = rows[item.index]!
              const nodeId = row.nodeId
              const above = rows[item.index - 1]
              // A branch starts here, or the one above has ended.
              const divided = above !== undefined && (row.armStart || row.depth < above.depth)
              const node = nodes.get(nodeId)
              if (!node) return null
              const visuals = getNodeVisuals(node.type, registry.get(node.type)?.icon)
              return (
                <div
                  key={nodeId}
                  data-index={item.index}
                  ref={windowed.measureElement}
                  data-strip-step={nodeId}
                  className="absolute left-0 w-full"
                  style={windowedRowStyle(item.start)}
                >
                  {divided && (
                    <span aria-hidden="true" className="mx-auto my-1 block h-px w-5 bg-border" />
                  )}
                  <div className="flex h-10 items-center justify-center">
                    <StepStripButton
                      nodeId={nodeId}
                      name={node.name}
                      current={activeIds.has(nodeId) || nodeId === selectedNodeId}
                      onPick={handlePick}
                    >
                      <StepIcon accent={visuals.accent}>{visuals.icon}</StepIcon>
                    </StepStripButton>
                  </div>
                </div>
              )
            })}
          </div>
        </div>
        {hasVersion && canEdit && (
          <StripButton
            label="Add step"
            onClick={handleAdd}
            className="border border-dashed border-border"
          >
            <Plus />
          </StripButton>
        )}
        <div className="mt-auto flex shrink-0 flex-col gap-1 py-2">
          <StripButton
            label="Variables"
            tip={`Environment variables (${formatShortcut(IDE_SHORTCUTS.envVars, isMac)})`}
            onClick={tools.onVariables}
            {...{ [VARIABLES_BUTTON]: '' }}
          >
            <FileKey />
          </StripButton>
          <StripButton
            label="Export"
            tip={tools.exportTitle}
            off={!tools.canExport}
            onClick={tools.onExport}
          >
            <Download />
          </StripButton>
        </div>
      </div>
    </TooltipProvider>
  )
}

function StepIcon({ accent, children }: { accent: string; children: ReactNode }) {
  return (
    <span className={cn('flex size-6 items-center justify-center rounded', accent)}>
      {children}
    </span>
  )
}

function StepStripButton({
  nodeId,
  name,
  current,
  onPick,
  children,
}: {
  nodeId: string
  name: string
  current: boolean
  onPick: (nodeId: string) => void
  children: ReactNode
}) {
  function handleClick() {
    onPick(nodeId)
  }
  return (
    <StripButton label={name} current={current} onClick={handleClick}>
      {children}
    </StripButton>
  )
}

function StripButton({
  label,
  tip = label,
  current = false,
  off = false,
  className,
  onClick,
  children,
  ...rest
}: {
  label: string
  /** The tooltip, when it says more than the name. */
  tip?: string
  current?: boolean
  /** Refused, but still focusable, so its tooltip can say why. */
  off?: boolean
  className?: string
  onClick: (event: MouseEvent<HTMLButtonElement>) => void
  children: ReactNode
}) {
  function handleClick(event: MouseEvent<HTMLButtonElement>) {
    if (!off) onClick(event)
  }
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button
          type="button"
          variant="ghost"
          size="icon"
          onClick={handleClick}
          aria-label={label}
          aria-current={current || undefined}
          aria-disabled={off || undefined}
          className={cn(
            'size-9 shrink-0 text-muted-foreground',
            current && 'ring-1 ring-inset ring-primary-ink',
            off && 'cursor-not-allowed opacity-45 hover:bg-transparent',
            className,
          )}
          {...rest}
        >
          {children}
        </Button>
      </TooltipTrigger>
      <TooltipContent side="right">{tip}</TooltipContent>
    </Tooltip>
  )
}
