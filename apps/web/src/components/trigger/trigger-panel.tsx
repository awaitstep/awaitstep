import { useMemo, useState } from 'react'
import { Trash2, X } from 'lucide-react'
import type { WorkflowTrigger } from '@awaitstep/ir'
import { Button } from '../ui/button'
import {
  SegmentedTab,
  SegmentedTabList,
  SegmentedTabPanel,
  SegmentedTabs,
} from '../ui/segmented-tabs'
import { cn } from '../../lib/utils'
import { TRIGGER_VISUALS } from '../../lib/node-icon-map'
import { problemsByTab, type TriggerTab } from '../../lib/trigger/trigger-edit'
import { TriggerHttpTab } from './trigger-http-tab'
import { TriggerInputsTab } from './trigger-inputs-tab'
import { TriggerScheduleTab } from './trigger-schedule-tab'

interface TriggerPanelProps {
  trigger: WorkflowTrigger
  kind: 'workflow' | 'script'
  readOnly: boolean
  onChange: (trigger: WorkflowTrigger) => void
  onRemove: () => void
  onClose: () => void
  /** Fills the space it is given (Code's sheet) rather than the canvas panel's width. */
  embedded?: boolean
}

function TabLabel({ text, problems }: { text: string; problems: number }) {
  return (
    <>
      {text}
      {problems > 0 && (
        <span
          aria-label={`${problems} problems`}
          className="h-1.5 w-1.5 rounded-full bg-status-error"
        />
      )}
    </>
  )
}

/** The Trigger node's settings: its inputs, its HTTP entry and its schedules. */
export function TriggerPanel({
  trigger,
  kind,
  readOnly,
  onChange,
  onRemove,
  onClose,
  embedded = false,
}: TriggerPanelProps) {
  const [tab, setTab] = useState<TriggerTab>('inputs')
  const problems = useMemo(() => problemsByTab(trigger), [trigger])

  function handleTab(value: string) {
    setTab(value as TriggerTab)
  }

  return (
    <div className={cn('flex h-full flex-col', embedded ? 'w-full' : 'w-[480px]')}>
      <div className="flex items-center justify-between border-b border-border px-4 py-3">
        <div className="flex items-center gap-2.5">
          <div
            className={cn(
              'flex h-7 w-7 shrink-0 items-center justify-center rounded-md',
              TRIGGER_VISUALS.accent,
            )}
          >
            {TRIGGER_VISUALS.paletteIcon}
          </div>
          <span className="text-sm font-semibold text-foreground">Trigger</span>
        </div>
        <div className="flex items-center gap-1">
          <Button
            variant="ghost"
            size="icon"
            className="h-7 w-7 text-destructive hover:text-destructive"
            aria-label="Remove trigger"
            disabled={readOnly}
            onClick={onRemove}
          >
            <Trash2 className="h-3.5 w-3.5" />
          </Button>
          <Button
            variant="ghost"
            size="icon"
            className="h-7 w-7 text-muted-foreground hover:text-foreground"
            aria-label="Close panel"
            onClick={onClose}
          >
            <X className="h-3.5 w-3.5" />
          </Button>
        </div>
      </div>
      <div className="flex-1 overflow-y-auto p-4 scrollbar-none">
        <SegmentedTabs value={tab} onValueChange={handleTab} className="flex flex-col gap-4">
          <SegmentedTabList>
            <SegmentedTab value="inputs">
              <TabLabel text="Inputs" problems={problems.inputs.length} />
            </SegmentedTab>
            <SegmentedTab value="http">
              <TabLabel text="HTTP" problems={problems.http.length} />
            </SegmentedTab>
            <SegmentedTab value="schedule">
              <TabLabel text="Schedule" problems={problems.schedule.length} />
            </SegmentedTab>
          </SegmentedTabList>
          <SegmentedTabPanel value="inputs">
            <TriggerInputsTab
              trigger={trigger}
              problems={problems.inputs}
              readOnly={readOnly}
              onChange={onChange}
            />
          </SegmentedTabPanel>
          <SegmentedTabPanel value="http">
            <TriggerHttpTab
              trigger={trigger}
              kind={kind}
              problems={problems.http}
              readOnly={readOnly}
              onChange={onChange}
            />
          </SegmentedTabPanel>
          <SegmentedTabPanel value="schedule">
            <TriggerScheduleTab
              trigger={trigger}
              problems={problems.schedule}
              readOnly={readOnly}
              onChange={onChange}
            />
          </SegmentedTabPanel>
        </SegmentedTabs>
      </div>
    </div>
  )
}
