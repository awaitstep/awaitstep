import { useMemo, useState, type ChangeEvent } from 'react'
import { handlerSuppliesParams, type ScheduleEntry } from '@awaitstep/ir'
import { Trash2 } from 'lucide-react'
import { Button } from '../ui/button'
import { FormField } from '../ui/form-field'
import { SearchableSelect } from '../ui/searchable-select'
import { SuggestInput } from '../ui/suggest-input'
import { SwitchField } from '../ui/switch-field'
import { Textarea } from '../ui/textarea'
import {
  SCHEDULE_PRESETS,
  entryWith,
  leftToHandler,
  paramsFromText,
  readSchedule,
  takenBack,
  timeZones,
  zonedTriggers,
} from '../deploy/schedule-model'

interface ScheduleListProps {
  label: string
  placeholder?: string
  items: ScheduleEntry[]
  /** What is wrong with each schedule's params, by row. */
  paramProblems?: string[][]
  /**
   * The inputs each run needs, as a blank example: given, every row shows its
   * params as the run's inputs, always open; without it they sit behind a toggle.
   */
  runInputs?: Record<string, unknown>
  onChange: (value: unknown) => void
}

const ZONE_OPTIONS = timeZones().map((zone) => ({ value: zone, label: zone }))
const PRESET_SUGGESTIONS = SCHEDULE_PRESETS.map((preset) => ({
  value: preset.cron,
  label: preset.label,
}))

const paramsKey = (params: unknown) => (params === undefined ? '' : JSON.stringify(params))

/** The schedules of a deployment: each a cron expression, its timezone and the params its runs get. */
export function ScheduleList({
  label,
  placeholder,
  items,
  paramProblems,
  runInputs,
  onChange,
}: ScheduleListProps) {
  // Worked out once for the list: each schedule's triggers depend on the others.
  const triggers = useMemo(() => zonedTriggers(items, Date.now()), [items])
  if (items.length === 0) return null
  return (
    <ul className="flex flex-col divide-y divide-border">
      {items.map((_, index) => (
        <ScheduleRow
          key={index}
          index={index}
          label={label}
          placeholder={placeholder}
          items={items}
          triggers={triggers[index]}
          problems={paramProblems?.[index] ?? []}
          runInputs={runInputs}
          onChange={onChange}
        />
      ))}
    </ul>
  )
}

function ScheduleRow({
  index,
  label,
  placeholder,
  items,
  problems,
  runInputs,
  onChange,
  triggers,
}: Omit<ScheduleListProps, 'paramProblems'> & {
  index: number
  problems: string[]
  triggers: string[] | undefined
}) {
  const entry = items[index] ?? ''
  const details = typeof entry === 'string' ? { cron: entry } : entry
  const name = `${label} ${index + 1}`
  // What was typed, with the params it stands for: shown only while the entry
  // still has those, so a row never shows another schedule's text.
  const [typed, setTyped] = useState<{ text: string; standsFor: string } | null>(null)
  const current = paramsKey(details.params)
  const paramsText =
    typed && typed.standsFor === current
      ? typed.text
      : details.params === undefined
        ? ''
        : JSON.stringify(details.params, null, 2)
  const [paramsOpen, setParamsOpen] = useState(details.params !== undefined)
  // Params that break the inputs stay open, so the problem sits beside its fix.
  const fromHandler = handlerSuppliesParams(entry)
  const showParams = !fromHandler && (runInputs !== undefined || paramsOpen || problems.length > 0)
  const paramsValid = paramsFromText(paramsText).ok
  const paramsError = !paramsValid
    ? 'This is not JSON yet.'
    : problems.length > 0
      ? problems.join(' · ')
      : undefined
  const reading = readSchedule(entry, Date.now())

  function replace(next: ScheduleEntry) {
    onChange(items.map((item, j) => (j === index ? next : item)))
  }

  function handleCron(cron: string) {
    replace(entryWith(entry, { cron }))
  }

  function handleZone(timezone: string) {
    replace(entryWith(entry, { timezone }))
  }

  function handleParams(e: ChangeEvent<HTMLTextAreaElement>) {
    const text = e.target.value
    const parsed = paramsFromText(text)
    // Text that is not JSON yet leaves the entry as it is.
    setTyped({ text, standsFor: parsed.ok ? paramsKey(parsed.params) : current })
    if (parsed.ok) replace(entryWith(entry, { params: parsed.params }))
  }

  function handleFromHandler(on: boolean) {
    replace(on ? leftToHandler(entry) : takenBack(entry, runInputs))
  }

  function handleToggleParams() {
    setParamsOpen(!showParams)
  }

  function handleRemove() {
    const rest = items.filter((_, j) => j !== index)
    onChange(rest.length > 0 ? rest : undefined)
  }

  return (
    <li className="flex flex-col gap-1.5 py-5 first:pt-0 last:pb-0">
      <div className="flex flex-wrap items-center gap-2">
        <SuggestInput
          label={name}
          className="min-w-[180px] flex-1"
          inputClassName="font-mono text-xs"
          value={details.cron}
          placeholder={placeholder}
          suggestions={PRESET_SUGGESTIONS}
          onChange={handleCron}
        />
        <SearchableSelect
          label="Timezone"
          value={details.timezone ?? 'UTC'}
          onChange={handleZone}
          options={ZONE_OPTIONS}
          searchPlaceholder="Search timezones"
        />
        {runInputs === undefined && !fromHandler && (
          <Button type="button" variant="ghost" size="sm" onClick={handleToggleParams}>
            Params
          </Button>
        )}
        <Button
          type="button"
          variant="ghost"
          size="icon"
          aria-label={`Remove ${details.cron || name}`}
          className="h-9 w-9 text-destructive hover:text-destructive"
          onClick={handleRemove}
        >
          <Trash2 className="h-3.5 w-3.5" />
        </Button>
      </div>
      {reading.state === 'problem' && (
        <p role="alert" className="text-xs text-status-error">
          {reading.problem}
        </p>
      )}
      {reading.state === 'ok' && (
        <p className="text-xs text-muted-foreground">Next: {reading.next.join(' · ')}</p>
      )}
      {triggers && (
        <p className="text-xs text-muted-foreground">
          Cloudflare runs it on UTC triggers{' '}
          <span className="font-mono">{triggers.join(' · ')}</span>
        </p>
      )}
      {(runInputs !== undefined || fromHandler) && (
        <SwitchField
          label="Inputs come from the handler"
          hint="handlers/scheduled.ts starts each run with its inputs."
          error={fromHandler && problems.length > 0 ? problems.join(' · ') : undefined}
          checked={fromHandler}
          onCheckedChange={handleFromHandler}
        />
      )}
      {showParams && (
        <FormField
          label={runInputs === undefined ? 'Params' : 'Inputs for each run'}
          hint={
            runInputs === undefined
              ? 'JSON given to each run this schedule starts.'
              : 'JSON, checked against the Inputs tab.'
          }
          error={paramsError}
        >
          <Textarea
            aria-label={`${name} ${runInputs === undefined ? 'params' : 'inputs'}`}
            aria-invalid={paramsError !== undefined}
            className="min-h-[60px] font-mono text-xs"
            value={paramsText}
            placeholder={
              runInputs === undefined ? '{ "source": "schedule" }' : JSON.stringify(runInputs)
            }
            onChange={handleParams}
          />
        </FormField>
      )}
    </li>
  )
}
