import { useState, useEffect, useId } from 'react'
import { visibleFields } from '@awaitstep/ir'
import type { ConfigField, ConfigSchemaSource } from '@awaitstep/ir'
import { Input } from '../ui/input'
import { Label } from '../ui/label'
import { Select } from '../ui/select'
import { formatDate } from '../../lib/time'
import { CodeEditor } from '../ui/code-editor'
import { ExpressionEditor } from './expression-editor'
import { DateTimePicker } from '../ui/datetime-picker'
import { cn } from '../../lib/utils'
import { useNodeExpressionErrors } from '../../hooks/use-node-expression-errors'
import { useNodeFieldControl } from '../../extensions/node-field-control'

interface DynamicFieldsProps {
  /** A node's tabs, or a flat field map: both read as one list. */
  configSchema: ConfigSchemaSource
  data: Record<string, unknown>
  onChange: (fieldId: string, value: unknown) => void
  /** The configured node's id — scopes expression completions to upstream refs. */
  nodeId?: string
  /** The code editors show without accepting edits; a disabled fieldset covers the native controls. */
  readOnly?: boolean
  /**
   * A message to show under a field, by field id ("Required"). A placed
   * node's `{{ … }}` problems are added on their own; these win over them.
   */
  errors?: Readonly<Record<string, string>>
}

export function DynamicFields({
  configSchema,
  data,
  onChange,
  nodeId,
  readOnly = false,
  errors,
}: DynamicFieldsProps) {
  const expressionErrors = useNodeExpressionErrors(nodeId, data, configSchema)
  // A field whose condition does not hold is not drawn; its value stays on the node.
  const fields = visibleFields(configSchema, data)
  return (
    <div className="space-y-4">
      {Object.entries(fields).map(([fieldId, field]) => (
        <DynamicField
          key={fieldId}
          field={field}
          value={data[fieldId]}
          onChange={(value) => onChange(fieldId, value)}
          nodeId={nodeId}
          readOnly={readOnly}
          error={ownEntry(errors, fieldId) ?? ownEntry(expressionErrors, fieldId)}
        />
      ))}
    </div>
  )
}

/** A message for a field, never one inherited from Object (a field named `constructor`). */
function ownEntry(
  messages: Readonly<Record<string, string>> | undefined,
  fieldId: string,
): string | undefined {
  return messages && Object.hasOwn(messages, fieldId) ? messages[fieldId] : undefined
}

interface DynamicFieldProps {
  field: ConfigField
  value: unknown
  onChange: (value: unknown) => void
  nodeId?: string
  /** Given to the control, so a `<Label htmlFor>` can name it (see `fieldTakesId`). */
  id?: string
  readOnly?: boolean
  error?: string
}

/** Whether `FieldRenderer` puts `id` on a single control a label can point at. */
export function fieldTakesId(field: ConfigField): boolean {
  switch (field.type) {
    case 'string':
      return field.validation?.format !== 'date-time'
    case 'number':
    case 'select':
      return true
    case 'textarea':
      // Highlighted text is in the code editor, which has no single control to label.
      return field.language === undefined
    case 'expression':
      return false
    case 'boolean':
    case 'multiselect':
    case 'secret':
    case 'code':
    case 'json':
      return false
    default:
      return true
  }
}

function DynamicField({ field, value, onChange, nodeId, readOnly, error }: DynamicFieldProps) {
  const id = useId()
  // An extension's control for the field, when one is installed for it.
  const drawControl = useNodeFieldControl(field.control)
  const controlId = drawControl || fieldTakesId(field) ? id : undefined
  return (
    <div className="space-y-1.5">
      <div className="flex items-center justify-between">
        <Label htmlFor={controlId} className="text-xs text-muted-foreground">
          {field.label}
          {field.required && <span className="ml-0.5 text-destructive">*</span>}
        </Label>
      </div>
      {drawControl ? (
        drawControl({ id, value, onChange, readOnly: readOnly === true })
      ) : (
        <FieldRenderer
          field={field}
          value={value}
          onChange={onChange}
          nodeId={nodeId}
          id={controlId}
          readOnly={readOnly}
        />
      )}
      {error && (
        <p role="alert" className="text-xs text-destructive">
          {error}
        </p>
      )}
      {field.description && <p className="text-xs text-muted-foreground/60">{field.description}</p>}
    </div>
  )
}

/** One field's control, by its schema type — shared with layouts that place fields themselves. */
export function FieldRenderer({
  field,
  value,
  onChange,
  nodeId,
  id,
  readOnly = false,
}: DynamicFieldProps) {
  const stringValue = String(value ?? '')

  switch (field.type) {
    case 'string': {
      if (field.validation?.format === 'duration') {
        return <DurationInput id={id} value={stringValue} onChange={onChange} />
      }
      if (field.validation?.format === 'date-time') {
        return <DateTimeField value={stringValue} onChange={onChange} />
      }
      return (
        <Input
          id={id}
          value={stringValue}
          onChange={(e) => onChange(e.target.value)}
          debounceMs={300}
          placeholder={field.placeholder}
          maxLength={field.validation?.maxLength}
        />
      )
    }

    case 'number':
      return (
        <Input
          id={id}
          type="number"
          value={value !== undefined && value !== null ? String(value) : ''}
          onChange={(e) => onChange(e.target.value ? Number(e.target.value) : undefined)}
          debounceMs={300}
          placeholder={field.placeholder}
          min={field.validation?.min}
          max={field.validation?.max}
        />
      )

    case 'boolean':
      return (
        <button
          type="button"
          role="switch"
          aria-checked={Boolean(value ?? field.default)}
          onClick={() => onChange(!(value ?? field.default))}
          className={cn(
            'relative inline-flex h-6 w-11 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors',
            (value ?? field.default) ? 'bg-primary' : 'bg-muted',
          )}
        >
          <span
            className={cn(
              'pointer-events-none block h-5 w-5 rounded-full bg-white shadow-sm transition-transform',
              (value ?? field.default) ? 'translate-x-5' : 'translate-x-0',
            )}
          />
        </button>
      )

    case 'select':
      return (
        <Select
          id={id}
          value={String(value ?? field.default ?? '')}
          onValueChange={onChange}
          options={(field.options ?? []).map((opt) => ({ value: opt, label: opt }))}
          className="w-full"
        />
      )

    case 'multiselect': {
      const selected = Array.isArray(value) ? (value as string[]) : []
      return (
        <div className="flex flex-wrap gap-1.5">
          {(field.options ?? []).map((opt) => {
            const isSelected = selected.includes(opt)
            return (
              <button
                key={opt}
                type="button"
                onClick={() => {
                  onChange(isSelected ? selected.filter((v) => v !== opt) : [...selected, opt])
                }}
                className={cn(
                  'rounded-md border px-2 py-1 text-xs transition-colors',
                  isSelected
                    ? 'border-primary-ink/40 bg-primary-ink/10 text-primary-ink'
                    : 'border-border bg-transparent text-muted-foreground hover:bg-muted/60',
                )}
              >
                {opt}
              </button>
            )
          })}
        </div>
      )
    }

    case 'secret':
      return (
        <div className="flex items-center gap-2 rounded-md border border-border bg-muted/30 px-3 py-2">
          <svg
            aria-hidden="true"
            xmlns="http://www.w3.org/2000/svg"
            viewBox="0 0 16 16"
            fill="currentColor"
            className="h-3.5 w-3.5 shrink-0 text-muted-foreground/50"
          >
            <path
              fillRule="evenodd"
              d="M8 1a3.5 3.5 0 0 0-3.5 3.5V7A1.5 1.5 0 0 0 3 8.5v5A1.5 1.5 0 0 0 4.5 15h7a1.5 1.5 0 0 0 1.5-1.5v-5A1.5 1.5 0 0 0 11.5 7V4.5A3.5 3.5 0 0 0 8 1Zm2 6V4.5a2 2 0 1 0-4 0V7h4Z"
              clipRule="evenodd"
            />
          </svg>
          <span className="font-mono text-sm text-muted-foreground">{field.envVarName}</span>
          <span className="ml-auto text-xs text-muted-foreground/40">from env</span>
        </div>
      )

    case 'code':
      return (
        <CodeEditor
          value={stringValue || String(field.default ?? '')}
          onChange={(v) => onChange(v)}
          debounceMs={300}
          language="typescript"
          height="160px"
          readOnly={readOnly}
        />
      )

    case 'json': {
      const jsonValue =
        value != null && typeof value === 'object'
          ? JSON.stringify(value, null, 2)
          : String(value ?? field.default ?? '')
      return (
        <CodeEditor
          value={jsonValue}
          onChange={(v) => {
            if (!v) {
              onChange(undefined)
              return
            }
            try {
              onChange(JSON.parse(v))
            } catch {
              // Don't propagate invalid JSON to the store —
              // the editor holds local state via debounce
            }
          }}
          debounceMs={300}
          language="json"
          height="120px"
          readOnly={readOnly}
        />
      )
    }

    case 'expression':
      if (nodeId) {
        return (
          <ExpressionEditor
            value={stringValue}
            onChange={onChange}
            nodeId={nodeId}
            placeholder={field.placeholder ?? '{{step_result.fieldName}}'}
          />
        )
      }
      return (
        <Input
          value={stringValue}
          onChange={(e) => onChange(e.target.value)}
          debounceMs={300}
          placeholder={field.placeholder ?? 'e.g. step_result.fieldName'}
          className="font-mono"
        />
      )

    case 'textarea':
      if (field.language) {
        return (
          <CodeEditor
            value={stringValue}
            onChange={(v) => onChange(v)}
            debounceMs={300}
            language={field.language}
            height="160px"
            readOnly={readOnly}
          />
        )
      }
      return (
        <textarea
          id={id}
          value={stringValue}
          onChange={(e) => onChange(e.target.value)}
          placeholder={field.placeholder}
          rows={4}
          className="flex w-full rounded-md border border-input bg-transparent px-3 py-2 text-sm ring-offset-background placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-50"
        />
      )

    default:
      return (
        <Input
          id={id}
          value={stringValue}
          onChange={(e) => onChange(e.target.value)}
          debounceMs={300}
          placeholder={field.placeholder}
        />
      )
  }
}

// ── Duration picker (number + unit) ──

const DURATION_UNITS = ['second', 'minute', 'hour', 'day'] as const
const MAX_SECONDS = 365 * 86400
const UNIT_TO_SECONDS: Record<string, number> = { second: 1, minute: 60, hour: 3600, day: 86400 }

function parseDurationValue(value: string): { amount: number; unit: string } {
  if (!value) return { amount: 0, unit: 'second' }
  const match = value.match(/^(\d+)\s*(.+?)s?$/)
  if (!match) return { amount: 0, unit: 'second' }
  const unit = match[2]!
  return {
    amount: Number(match[1]),
    unit: DURATION_UNITS.includes(unit as (typeof DURATION_UNITS)[number]) ? unit : 'second',
  }
}

function clampDuration(amount: number, unit: string): number {
  const unitSeconds = UNIT_TO_SECONDS[unit] ?? 1
  const maxForUnit = Math.floor(MAX_SECONDS / unitSeconds)
  return Math.min(Math.max(1, amount), maxForUnit)
}

function DurationInput({
  id,
  value,
  onChange,
}: {
  id?: string
  value: string
  onChange: (value: unknown) => void
}) {
  const { amount, unit } = parseDurationValue(value)
  const maxForUnit = Math.floor(MAX_SECONDS / (UNIT_TO_SECONDS[unit] ?? 1))
  const [localAmount, setLocalAmount] = useState(String(amount || ''))

  useEffect(() => {
    setLocalAmount(String(amount || ''))
  }, [amount])

  // Leaving the field writes only a change: an unset duration passed over
  // stays unset (an empty string would read as "set" to the step config).
  function handleBlur() {
    const num = Number(localAmount)
    const unset = !localAmount.trim() || isNaN(num) || num <= 0
    const next = unset ? '' : `${clampDuration(num, unit)} ${unit}`
    if (!unset) setLocalAmount(String(clampDuration(num, unit)))
    if (next !== value) onChange(next)
  }

  return (
    <div className="flex gap-2">
      <Input
        id={id}
        type="number"
        min={1}
        max={maxForUnit}
        value={localAmount}
        onChange={(e) => setLocalAmount(e.target.value)}
        onBlur={handleBlur}
        placeholder="10"
        className="flex-1"
      />
      <Select
        value={unit}
        onValueChange={(v) => {
          const num = Number(localAmount) || 10
          const clamped = clampDuration(num, v)
          setLocalAmount(String(clamped))
          onChange(`${clamped} ${v}`)
        }}
        options={DURATION_UNITS.map((u) => ({ value: u, label: u }))}
        className="w-28"
      />
    </div>
  )
}

// ── DateTime picker ──

function DateTimeField({ value, onChange }: { value: string; onChange: (value: unknown) => void }) {
  const minDateTime = new Date(Date.now() + 60 * 60 * 1000)
  const selectedDate = value ? new Date(value) : null
  const isPast = selectedDate && selectedDate < minDateTime

  return (
    <div className="space-y-1.5">
      <DateTimePicker
        value={selectedDate}
        minDate={minDateTime}
        onChange={(date) => onChange(date ? date.toISOString() : '')}
        placeholder="Pick a date & time"
      />
      {isPast && (
        <p className="text-xs text-destructive">
          Selected time is in the past. Must be at least 1 hour from now.
        </p>
      )}
      {selectedDate && !isPast && (
        <div className="rounded-lg bg-muted/40 px-2.5 py-2 text-xs text-muted-foreground/60">
          Will resume at {formatDate(selectedDate)}
        </div>
      )}
    </div>
  )
}
