import { useMemo, useState } from 'react'
import type { WorkflowTrigger } from '@awaitstep/ir'
import { problemsByTab, type TriggerTab } from '../../lib/trigger/trigger-edit'
import { SettingsFrame } from '../canvas/node-settings/settings-frame'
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
}

const TABS: readonly { id: TriggerTab; label: string }[] = [
  { id: 'inputs', label: 'Inputs' },
  { id: 'http', label: 'HTTP' },
  { id: 'schedule', label: 'Schedule' },
]

/** The Trigger node's settings (48h): its inputs, its HTTP entry and its schedules. */
export function TriggerPanel({
  trigger,
  kind,
  readOnly,
  onChange,
  onRemove,
  onClose,
}: TriggerPanelProps) {
  const [tab, setTab] = useState<TriggerTab>('inputs')
  const problems = useMemo(() => problemsByTab(trigger), [trigger])
  const messages = [...problems.inputs, ...problems.http, ...problems.schedule].map(
    (problem) => problem.message,
  )

  function handleTab(value: string) {
    setTab(value as TriggerTab)
  }

  return (
    <SettingsFrame
      title={<span className="block truncate px-1 text-sm font-semibold">Trigger</span>}
      onDelete={onRemove}
      deleteLabel="Remove trigger"
      deleteDisabled={readOnly}
      onClose={onClose}
      tabs={TABS.map((t) => ({ ...t, problem: problems[t.id].length > 0 }))}
      activeTab={tab}
      onTabChange={handleTab}
      problems={messages}
    >
      {tab === 'inputs' && (
        <TriggerInputsTab
          trigger={trigger}
          problems={problems.inputs}
          readOnly={readOnly}
          onChange={onChange}
        />
      )}
      {tab === 'http' && (
        <TriggerHttpTab
          trigger={trigger}
          kind={kind}
          problems={problems.http}
          readOnly={readOnly}
          onChange={onChange}
        />
      )}
      {tab === 'schedule' && (
        <TriggerScheduleTab
          trigger={trigger}
          problems={problems.schedule}
          readOnly={readOnly}
          onChange={onChange}
        />
      )}
    </SettingsFrame>
  )
}
