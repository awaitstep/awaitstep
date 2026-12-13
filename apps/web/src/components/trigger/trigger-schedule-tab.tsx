import type { ScheduleEntry, ValidationError, WorkflowTrigger } from '@awaitstep/ir'
import { Plus } from 'lucide-react'
import { Button } from '../ui/button'
import { ScheduleList } from './schedule-list'
import { inputsSkeleton, setSchedules } from '../../lib/trigger/trigger-edit'
import { scheduleProblems } from '../../lib/trigger/schedule-problems'
import { readSchedule } from '../deploy/schedule-model'

interface ScheduleTabProps {
  trigger: WorkflowTrigger
  problems: ValidationError[]
  readOnly: boolean
  onChange: (trigger: WorkflowTrigger) => void
}

/** Cron schedules that start runs, each with its timezone and the inputs it sends. */
export function TriggerScheduleTab({ trigger, problems, readOnly, onChange }: ScheduleTabProps) {
  const schedules = trigger.schedules ?? []
  const runInputs = inputsSkeleton(trigger.inputs)
  const { paramProblems, listed } = scheduleProblems(problems, schedules.length, (index) => {
    const entry = schedules[index]
    return entry !== undefined && readSchedule(entry, Date.now()).state === 'problem'
  })

  function handleChange(value: unknown) {
    onChange(setSchedules(trigger, value as ScheduleEntry[] | undefined))
  }

  // A new schedule starts with the inputs its runs must send, blank to fill in.
  function handleAdd() {
    const entry: ScheduleEntry =
      Object.keys(runInputs).length > 0 ? { cron: '0 9 * * *', params: runInputs } : '0 9 * * *'
    onChange(setSchedules(trigger, [...schedules, entry]))
  }

  return (
    <fieldset disabled={readOnly} className="flex flex-col gap-3">
      <p className="text-xs text-muted-foreground">
        {schedules.length === 0
          ? 'No schedules. Add one to start runs on a timetable.'
          : 'Each schedule starts runs on its timetable, with the inputs you give it.'}
      </p>
      <ScheduleList
        label="Schedule"
        placeholder="0 9 * * MON-FRI"
        items={schedules}
        paramProblems={paramProblems}
        runInputs={trigger.inputs.length > 0 ? runInputs : undefined}
        onChange={handleChange}
      />
      {listed.length > 0 && (
        <ul role="alert" className="flex flex-col gap-1 text-xs text-status-error">
          {listed.map((problem) => (
            <li key={`${problem.path}:${problem.message}`}>{problem.message}</li>
          ))}
        </ul>
      )}
      {!readOnly && (
        <Button type="button" variant="outline" size="sm" className="w-fit" onClick={handleAdd}>
          <Plus className="h-3.5 w-3.5" />
          Add schedule
        </Button>
      )}
    </fieldset>
  )
}
