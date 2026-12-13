import {
  TRIGGER_METHODS,
  type HttpMethod,
  type ValidationError,
  type WorkflowTrigger,
} from '@awaitstep/ir'
import { FormField } from '../ui/form-field'
import { Select } from '../ui/select'
import { Switch } from '../ui/switch'
import { inputsArriveIn, setHttp, setMethod } from '../../lib/trigger/trigger-edit'

const METHOD_OPTIONS = TRIGGER_METHODS.map((method) => ({ value: method, label: method }))

interface HttpTabProps {
  trigger: WorkflowTrigger
  kind: 'workflow' | 'script'
  problems: ValidationError[]
  readOnly: boolean
  onChange: (trigger: WorkflowTrigger) => void
}

/** Whether a request to the deployed URL starts a run, and with which method. */
export function TriggerHttpTab({ trigger, kind, problems, readOnly, onChange }: HttpTabProps) {
  const on = trigger.http !== undefined

  function handleToggle(next: boolean) {
    onChange(setHttp(trigger, next))
  }

  function handleMethod(method: string) {
    onChange(setMethod(trigger, method as HttpMethod))
  }

  return (
    <fieldset disabled={readOnly} className="flex flex-col gap-4">
      <div className="flex items-center gap-2 text-sm text-foreground">
        <Switch checked={on} onCheckedChange={handleToggle} label="Start over HTTP" />
        Start over HTTP
      </div>
      {on ? (
        <>
          <FormField label="Method" hint={inputsArriveIn(trigger)}>
            <Select
              value={trigger.http!.method}
              onValueChange={handleMethod}
              options={METHOD_OPTIONS}
            />
          </FormField>
          <p className="text-xs text-muted-foreground">
            {kind === 'script'
              ? 'Anyone with the link can run this function and get its result. Requests with missing or wrong inputs are turned away.'
              : 'Anyone with the link can start a run. Requests with missing or wrong inputs are turned away.'}
          </p>
        </>
      ) : problems.length > 0 ? (
        <ul role="alert" className="flex flex-col gap-1 text-xs text-status-error">
          {problems.map((problem) => (
            <li key={problem.message}>{problem.message}</li>
          ))}
        </ul>
      ) : (
        <p className="text-xs text-muted-foreground">
          {kind === 'script'
            ? 'The link is off, so nothing can call this function. It runs only on its schedules.'
            : 'The link is off. Runs start from schedules or from AwaitStep, and waiting runs still get their events.'}
        </p>
      )}
    </fieldset>
  )
}
