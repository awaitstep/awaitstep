import { useState, type ChangeEvent } from 'react'
import { Plus, Trash2 } from 'lucide-react'
import type {
  TriggerInput,
  TriggerInputFormat,
  TriggerInputType,
  ValidationError,
  WorkflowTrigger,
} from '@awaitstep/ir'
import { Button } from '../ui/button'
import { ChipInput } from '../ui/chip-input'
import { FormField } from '../ui/form-field'
import { Input } from '../ui/input'
import { Select } from '../ui/select'
import { Switch } from '../ui/switch'
import {
  addInput,
  defaultFromText,
  defaultToText,
  inputProblems,
  numberFromText,
  removeInput,
  updateInput,
} from '../../lib/trigger/trigger-edit'

const TYPE_OPTIONS: { value: TriggerInputType; label: string }[] = [
  { value: 'string', label: 'Text' },
  { value: 'number', label: 'Number' },
  { value: 'integer', label: 'Whole number' },
  { value: 'boolean', label: 'True / false' },
  { value: 'object', label: 'Object' },
  { value: 'array', label: 'List' },
]

const ITEM_TYPE_OPTIONS = TYPE_OPTIONS.filter((option) => option.value !== 'array')

const FORMAT_OPTIONS = [
  { value: 'any', label: 'Any text' },
  { value: 'email', label: 'Email' },
  { value: 'url', label: 'URL' },
  { value: 'uuid', label: 'UUID' },
  { value: 'datetime', label: 'Date and time' },
]

interface InputsTabProps {
  trigger: WorkflowTrigger
  problems: ValidationError[]
  readOnly: boolean
  onChange: (trigger: WorkflowTrigger) => void
}

/** The values a run takes, each with its type and rules. */
export function TriggerInputsTab({ trigger, problems, readOnly, onChange }: InputsTabProps) {
  function handleAdd() {
    onChange(addInput(trigger))
  }

  return (
    <div className="flex flex-col gap-3">
      <p className="text-xs text-muted-foreground">
        {trigger.inputs.length === 0
          ? 'No inputs: a run takes whatever it is sent.'
          : 'A run must be sent these. Anything else is dropped.'}
      </p>
      {trigger.inputs.map((input, index) => (
        <InputRow
          key={index}
          input={input}
          problems={inputProblems(problems, index)}
          readOnly={readOnly}
          onPatch={(patch) => onChange(updateInput(trigger, index, patch))}
          onRemove={() => onChange(removeInput(trigger, index))}
        />
      ))}
      {!readOnly && (
        <Button type="button" variant="outline" size="sm" className="w-fit" onClick={handleAdd}>
          <Plus className="h-3.5 w-3.5" />
          Add input
        </Button>
      )}
    </div>
  )
}

interface InputRowProps {
  input: TriggerInput
  problems: string[]
  readOnly: boolean
  onPatch: (patch: Partial<TriggerInput>) => void
  onRemove: () => void
}

function InputRow({ input, problems, readOnly, onPatch, onRemove }: InputRowProps) {
  const required = input.required !== false

  function handleName(event: ChangeEvent<HTMLInputElement>) {
    onPatch({ name: event.target.value.trim() })
  }

  function handleType(type: string) {
    onPatch({ type: type as TriggerInputType })
  }

  // A default only fills a value left out, so a required input has none.
  function handleRequired(on: boolean) {
    onPatch(on ? { required: undefined, default: undefined } : { required: false })
  }

  function handleDefault(event: ChangeEvent<HTMLInputElement>) {
    onPatch({ default: defaultFromText(input.type, event.target.value) })
  }

  return (
    <fieldset
      disabled={readOnly}
      className="flex flex-col gap-3 rounded-lg border border-border p-3"
      aria-label={`Input ${input.name}`}
    >
      <div className="flex items-end gap-2">
        <div className="flex-1">
          <FormField label="Name">
            <Input value={input.name} onChange={handleName} className="font-mono text-xs" />
          </FormField>
        </div>
        <div className="w-36">
          <FormField label="Type">
            <Select value={input.type} onValueChange={handleType} options={TYPE_OPTIONS} />
          </FormField>
        </div>
        <Button
          type="button"
          variant="ghost"
          size="icon"
          className="h-9 w-9 text-destructive hover:text-destructive"
          aria-label={`Remove ${input.name}`}
          onClick={onRemove}
        >
          <Trash2 className="h-3.5 w-3.5" />
        </Button>
      </div>
      <div className="flex items-center gap-2 text-xs text-foreground/80">
        <Switch checked={required} onCheckedChange={handleRequired} label="Required" />
        Required
      </div>
      {!required && (
        <FormField label="Default" optional hint="Used when a run leaves it out.">
          <Input
            value={defaultToText(input.default)}
            onChange={handleDefault}
            className="font-mono text-xs"
          />
        </FormField>
      )}
      {/* Keyed by the name: a row removed above hands this one another input. */}
      <InputRules key={input.name} input={input} onPatch={onPatch} />
      {problems.length > 0 && (
        <ul role="alert" className="flex flex-col gap-1 text-xs text-status-error">
          {problems.map((problem) => (
            <li key={problem}>{problem}</li>
          ))}
        </ul>
      )}
    </fieldset>
  )
}

function NumberRule({
  label,
  value,
  onChange,
}: {
  label: string
  value: number | undefined
  onChange: (value: number | undefined) => void
}) {
  function handleChange(event: ChangeEvent<HTMLInputElement>) {
    const parsed = numberFromText(event.target.value)
    if (parsed !== null) onChange(parsed)
  }
  return (
    <FormField label={label} optional>
      <Input type="number" value={value ?? ''} onChange={handleChange} />
    </FormField>
  )
}

/** The rules the input's type takes. */
function InputRules({
  input,
  onPatch,
}: {
  input: TriggerInput
  onPatch: (patch: Partial<TriggerInput>) => void
}) {
  if (input.type === 'number' || input.type === 'integer') {
    return (
      <div className="grid grid-cols-2 gap-2">
        <NumberRule label="Minimum" value={input.min} onChange={(min) => onPatch({ min })} />
        <NumberRule label="Maximum" value={input.max} onChange={(max) => onPatch({ max })} />
      </div>
    )
  }
  if (input.type === 'array') {
    return <ListItemRule input={input} onPatch={onPatch} />
  }
  if (input.type === 'string') return <TextRules input={input} onPatch={onPatch} />
  return null
}

function ListItemRule({
  input,
  onPatch,
}: {
  input: TriggerInput
  onPatch: (patch: Partial<TriggerInput>) => void
}) {
  function handleItemType(type: string) {
    onPatch({ items: type === 'any' ? undefined : { type: type as TriggerInputType } })
  }
  return (
    <FormField label="Each item">
      <Select
        value={input.items?.type ?? 'any'}
        onValueChange={handleItemType}
        options={[{ value: 'any', label: 'Anything' }, ...ITEM_TYPE_OPTIONS]}
      />
    </FormField>
  )
}

function TextRules({
  input,
  onPatch,
}: {
  input: TriggerInput
  onPatch: (patch: Partial<TriggerInput>) => void
}) {
  const [draft, setDraft] = useState('')
  const allowed = input.enum ?? []

  function handleFormat(format: string) {
    onPatch({ format: format === 'any' ? undefined : (format as TriggerInputFormat) })
  }

  function handleCommit(text: string) {
    const added = text
      .split(/[\s,;]+/)
      .map((value) => value.trim())
      .filter((value) => value !== '' && !allowed.includes(value))
    setDraft('')
    // Allowed values replace the other text rules, so those go.
    if (added.length > 0) {
      onPatch({
        enum: [...allowed, ...added],
        format: undefined,
        minLength: undefined,
        maxLength: undefined,
        pattern: undefined,
      })
    }
  }

  function handleRemoveAllowed(value: string) {
    const rest = allowed.filter((known) => known !== value)
    onPatch({ enum: rest.length > 0 ? rest : undefined })
  }

  function handlePattern(event: ChangeEvent<HTMLInputElement>) {
    onPatch({ pattern: event.target.value || undefined })
  }

  return (
    <div className="flex flex-col gap-3">
      <FormField label="Allowed values" optional hint="Leave empty to allow any text.">
        <ChipInput
          values={allowed}
          draft={draft}
          onDraftChange={setDraft}
          onCommit={handleCommit}
          onRemove={handleRemoveAllowed}
          placeholder="free, pro"
        />
      </FormField>
      {allowed.length === 0 && (
        <>
          <FormField label="Format">
            <Select
              value={input.format ?? 'any'}
              onValueChange={handleFormat}
              options={FORMAT_OPTIONS}
            />
          </FormField>
          <div className="grid grid-cols-2 gap-2">
            <NumberRule
              label="Min characters"
              value={input.minLength}
              onChange={(minLength) => onPatch({ minLength })}
            />
            <NumberRule
              label="Max characters"
              value={input.maxLength}
              onChange={(maxLength) => onPatch({ maxLength })}
            />
          </div>
          <FormField label="Pattern" optional hint="A regular expression the text must match.">
            <Input
              value={input.pattern ?? ''}
              onChange={handlePattern}
              className="font-mono text-xs"
              placeholder="^[A-Z]{3}$"
            />
          </FormField>
        </>
      )}
    </div>
  )
}
