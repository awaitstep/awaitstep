import type { ReactNode } from 'react'
import { KeyRound } from 'lucide-react'
import { configFields, isFieldVisible, visibleFields, type NodeTabKind } from '@awaitstep/ir'
import type { ConfigField, ConfigSchemaSource } from '@awaitstep/ir'
import { Button } from '../ui/button'
import { CodeEditor } from '../ui/code-editor'
import { DateTimePicker } from '../ui/datetime-picker'
import { DurationInput } from '../ui/duration-input'
import { FormField, labelIdOf } from '../ui/form-field'
import { Input } from '../ui/input'
import { KeyValueRows } from '../ui/key-value-rows'
import { Select } from '../ui/select'
import { Switch } from '../ui/switch'
import { SwitchField } from '../ui/switch-field'
import { Textarea } from '../ui/textarea'
import { ToggleChips } from '../ui/toggle-chips'
import { ExpressionEditor } from './expression-editor'
import { CallInputsField } from './call-inputs-field'
import { CallTargetField } from './call-target-field'
import { useNodeExpressionErrors } from '../../hooks/use-node-expression-errors'
import { useNodeFieldControl } from '../../extensions/node-field-control'
import { fieldIsOptional, hasValue, optionLabel } from '../../lib/canvas/node-fields'
import { paramAt, withParam } from '../../lib/canvas/call-target'
import { cn } from '../../lib/utils'

interface DynamicFieldsProps {
  /** A node's tabs, or a flat field map: visibility reads every field. */
  configSchema: ConfigSchemaSource
  data: Record<string, unknown>
  onChange: (fieldId: string, value: unknown) => void
  /** Draw only these fields (one tab's), in schema order. Every visible field when left out. */
  only?: readonly string[]
  /** The configured node's id — scopes expression completions to upstream refs. */
  nodeId?: string
  /** The code editors show without accepting edits; a disabled fieldset covers the native controls. */
  readOnly?: boolean
  /**
   * A message to show under a field, by field id ("Required"). A placed
   * node's `{{ … }}` problems are added on their own; these win over them.
   */
  errors?: Readonly<Record<string, string>>
  /** Fields that must be filled although the schema does not say so: they never read "Optional". */
  requiredFields?: ReadonlySet<string>
  /** The node's type: a call target's control draws what its node calls. */
  nodeType?: string
  /** Where the node is placed: in a function, the fields only a workflow shows are not drawn. */
  kind?: NodeTabKind
}

/**
 * A node's fields, each drawn by the one control for its type. A field whose
 * condition does not hold is not drawn; when it still holds a value, the
 * field that hides it offers Clear.
 */
export function DynamicFields({
  configSchema,
  data,
  onChange,
  only,
  nodeId,
  readOnly = false,
  errors,
  requiredFields,
  nodeType = '',
  kind,
}: DynamicFieldsProps) {
  const expressionErrors = useNodeExpressionErrors(nodeId, data, configSchema)
  const visible = visibleFields(configSchema, data, { kind })
  // A call's inputs field draws the code field it stands in for, as a form or as that field.
  const drawnByInputs = new Set(
    Object.values(visible).flatMap((field) =>
      field.type === 'callInputs' && field.codeField ? [field.codeField] : [],
    ),
  )
  const shown = Object.entries(visible).filter(
    ([fieldId]) => (!only || only.includes(fieldId)) && !drawnByInputs.has(fieldId),
  )

  function drawField(fieldId: string, field: ConfigField) {
    return (
      <div key={fieldId} className="flex flex-col gap-2">
        <NodeField
          field={field}
          value={data[fieldId]}
          onChange={(value) => onChange(fieldId, value)}
          nodeId={nodeId}
          readOnly={readOnly}
          required={requiredFields?.has(fieldId)}
          error={ownEntry(errors, fieldId) ?? ownEntry(expressionErrors, fieldId)}
        />
        <HiddenValues
          configSchema={configSchema}
          data={data}
          controllerId={fieldId}
          onChange={onChange}
        />
      </div>
    )
  }

  /** Draws the code field a call's inputs field stands in for, while it shows. */
  function codeDrawer(field: ConfigField): () => ReactNode {
    const codeField = field.codeField ?? ''
    const code = Object.hasOwn(visible, codeField) ? visible[codeField] : undefined
    return () => (code ? drawField(codeField, code) : null)
  }

  return (
    <div className="flex flex-col gap-4">
      {shown.map(([fieldId, field]) => {
        if (field.type === 'callInputs') {
          return (
            <CallInputsField
              key={fieldId}
              field={field}
              nodeType={nodeType}
              data={data}
              onChange={onChange}
              readOnly={readOnly}
              error={ownEntry(errors, fieldId) ?? ownEntry(expressionErrors, fieldId)}
              drawCode={codeDrawer(field)}
            />
          )
        }
        // These write more than their own value: the pick or names beside the switch, a key inside params.
        if (field.type === 'callTarget') {
          return (
            <CallTargetField
              key={fieldId}
              fieldId={fieldId}
              nodeType={nodeType}
              data={data}
              onChange={onChange}
              errors={errors}
              readOnly={readOnly}
            />
          )
        }
        if (field.type === 'json' && field.keys) {
          return (
            <KeyedJsonFields
              key={fieldId}
              field={field}
              keys={field.keys}
              value={data[fieldId]}
              onChange={(value) => onChange(fieldId, value)}
            />
          )
        }
        return drawField(fieldId, field)
      })}
    </div>
  )
}

/**
 * A JSON field whose schema names its keys (`cf.binding`): one labelled
 * input per key, each writing its key and keeping every other one.
 */
function KeyedJsonFields({
  field,
  keys,
  value,
  onChange,
}: {
  field: ConfigField
  keys: NonNullable<ConfigField['keys']>
  value: unknown
  onChange: (value: unknown) => void
}) {
  return (
    <div className="flex flex-col gap-4">
      {field.description && <p className="text-xs text-muted-foreground">{field.description}</p>}
      {Object.entries(keys).map(([key, about]) => (
        <KeyedJsonInput
          key={key}
          dottedKey={key}
          label={about.label}
          hint={about.description}
          placeholder={about.placeholder}
          value={value}
          onChange={onChange}
        />
      ))}
    </div>
  )
}

function KeyedJsonInput({
  dottedKey,
  label,
  hint,
  placeholder,
  value,
  onChange,
}: {
  dottedKey: string
  label: string
  hint?: string
  placeholder?: string
  value: unknown
  onChange: (value: unknown) => void
}) {
  // The debounced write runs with the latest render's handler, so another key typed meanwhile is kept.
  function handleChange(event: React.ChangeEvent<HTMLInputElement>) {
    onChange(withParam(value, dottedKey, event.target.value.trim()))
  }
  return (
    <FormField label={label} hint={hint} optional>
      <Input
        value={paramAt(value, dottedKey)}
        onChange={handleChange}
        debounceMs={300}
        placeholder={placeholder}
        maxLength={128}
        className="font-mono"
      />
    </FormField>
  )
}

/** A message for a field, never one inherited from Object (a field named `constructor`). */
function ownEntry(
  messages: Readonly<Record<string, string>> | undefined,
  fieldId: string,
): string | undefined {
  return messages && Object.hasOwn(messages, fieldId) ? messages[fieldId] : undefined
}

interface NodeFieldProps {
  field: ConfigField
  value: unknown
  onChange: (value: unknown) => void
  nodeId?: string
  readOnly?: boolean
  error?: string
  /** Shown with no "Optional" although the schema does not mark it required. */
  required?: boolean
  /** Replaces the schema's label (a layout's shorter wording). */
  label?: string
  /** Replaces the schema's description. */
  hint?: string
}

/** One field: its label, the control for its type, and one line under it. */
export function NodeField({
  field,
  value,
  onChange,
  nodeId,
  readOnly = false,
  error,
  required,
  label = field.label,
  hint = field.description,
}: NodeFieldProps) {
  // An extension's control for the field, when one is installed for it.
  const drawControl = useNodeFieldControl(field.control)
  if (field.type === 'boolean' && !drawControl) {
    return (
      <SwitchField
        label={label}
        hint={hint}
        error={error}
        checked={Boolean(value ?? field.default)}
        onCheckedChange={onChange}
      />
    )
  }
  return (
    <FormField
      label={label}
      hint={hint}
      error={error}
      required={field.required || required}
      optional={!required && fieldIsOptional(field)}
    >
      {drawControl ? (
        <ExtensionControl
          draw={drawControl}
          value={value}
          onChange={onChange}
          readOnly={readOnly}
        />
      ) : (
        <FieldControl
          field={field}
          value={value}
          onChange={onChange}
          nodeId={nodeId}
          readOnly={readOnly}
        />
      )}
    </FormField>
  )
}

interface ControlAttributes {
  /** Ids and `aria-*` from `FormField`. */
  id?: string
  'aria-describedby'?: string
  'aria-invalid'?: boolean
  'aria-required'?: boolean
}

/**
 * For a control with no single element to label (rows, chips, an editor): its
 * box is a group named by the field's label. `aria-required` has no place on a group.
 */
function boxAttributes({
  'aria-required': _required,
  ...attributes
}: ControlAttributes): ControlAttributes & { role: 'group'; 'aria-labelledby'?: string } {
  return {
    ...attributes,
    role: 'group',
    'aria-labelledby': attributes.id ? labelIdOf(attributes.id) : undefined,
  }
}

function ExtensionControl({
  draw,
  value,
  onChange,
  readOnly,
  id,
  'aria-required': _required,
  ...rest
}: ControlAttributes & {
  draw: NonNullable<ReturnType<typeof useNodeFieldControl>>
  value: unknown
  onChange: (value: unknown) => void
  readOnly: boolean
}) {
  return (
    <div {...rest} className="min-w-0" role="group" aria-labelledby={id && labelIdOf(id)}>
      {draw({ id: id ?? '', value, onChange, readOnly })}
    </div>
  )
}

interface FieldControlProps extends ControlAttributes {
  field: ConfigField
  value: unknown
  onChange: (value: unknown) => void
  nodeId?: string
  readOnly?: boolean
}

/**
 * The one control for a field's type (board 48a). Wrap it in `FormField`:
 * the label and messages land on the control, or on its box when the
 * control is an editor with no single element to label.
 */
export function FieldControl({
  field,
  value,
  onChange,
  nodeId,
  readOnly = false,
  ...attributes
}: FieldControlProps) {
  const text = value === undefined || value === null ? '' : String(value)
  const box = boxAttributes(attributes)

  function handleNumberChange(event: React.ChangeEvent<HTMLInputElement>) {
    onChange(event.target.value ? Number(event.target.value) : undefined)
  }

  switch (field.type) {
    case 'string': {
      if (field.validation?.format === 'duration') {
        return (
          <DurationInput
            {...attributes}
            value={text}
            onChange={onChange}
            placeholder={field.placeholder ?? stringDefault(field)}
          />
        )
      }
      if (field.validation?.format === 'date-time') {
        return <DateTimeControl {...attributes} value={text} onChange={onChange} />
      }
      return (
        <Input
          {...attributes}
          value={text}
          onChange={(e) => onChange(e.target.value)}
          debounceMs={300}
          placeholder={field.placeholder}
          maxLength={field.validation?.maxLength}
          // A name or id reads in mono.
          className={cn(field.validation?.pattern && 'font-mono')}
        />
      )
    }

    case 'number':
      return (
        <Input
          {...attributes}
          type="number"
          value={text}
          onChange={handleNumberChange}
          debounceMs={300}
          placeholder={field.placeholder ?? stringDefault(field)}
          min={field.validation?.min}
          max={field.validation?.max}
          className="font-mono"
        />
      )

    case 'boolean':
      // `NodeField` draws a boolean as a switch row; this is the bare switch.
      return (
        <Switch
          id={attributes.id}
          checked={Boolean(value ?? field.default)}
          onCheckedChange={onChange}
          label={field.label}
        />
      )

    case 'select':
      return (
        <Select
          {...attributes}
          value={String(value ?? field.default ?? '')}
          onValueChange={onChange}
          options={(field.options ?? []).map((option) => ({
            value: option,
            label: optionLabel(option),
          }))}
          className="w-full"
        />
      )

    case 'multiselect':
      return (
        <ToggleChips
          {...box}
          options={(field.options ?? []).map((option) => ({ value: option, label: option }))}
          value={Array.isArray(value) ? (value as string[]) : []}
          onChange={onChange}
        />
      )

    case 'secret':
      return (
        <span
          {...box}
          className="flex h-10 w-full items-center gap-2 rounded-md border border-input bg-card px-3"
        >
          <KeyRound aria-hidden="true" className="size-3.5 shrink-0 text-muted-foreground" />
          <span className="truncate font-mono text-sm text-foreground/80">{field.envVarName}</span>
          <span className="ml-auto shrink-0 text-xs text-muted-foreground">From variables</span>
        </span>
      )

    case 'json':
      if (field.flatObject) {
        return (
          <KeyValueRows
            {...box}
            value={value}
            onChange={onChange}
            label={field.label}
            addLabel={`Add ${singular(field.label)}`}
            readOnly={readOnly}
          />
        )
      }
      return (
        <div {...box} className="min-w-0">
          <CodeEditor
            value={jsonText(value, field)}
            onChange={(v) => writeJson(v, onChange)}
            debounceMs={300}
            language="json"
            height="120px"
            title={field.label}
            readOnly={readOnly}
          />
        </div>
      )

    case 'code':
      return (
        <div {...box} className="min-w-0">
          <CodeEditor
            value={text || String(field.default ?? '')}
            onChange={onChange}
            debounceMs={300}
            language={field.language ?? 'typescript'}
            // A step's own code, which is statements, has its own tab.
            holdsValue
            height="160px"
            title={field.label}
            readOnly={readOnly}
          />
        </div>
      )

    case 'expression':
      if (nodeId) {
        return (
          <div {...box} className="min-w-0">
            <ExpressionEditor
              value={text}
              onChange={onChange}
              nodeId={nodeId}
              placeholder={field.placeholder ?? '{{step_result.fieldName}}'}
              readOnly={readOnly}
            />
          </div>
        )
      }
      return (
        <Input
          {...attributes}
          value={text}
          onChange={(e) => onChange(e.target.value)}
          debounceMs={300}
          placeholder={field.placeholder ?? 'step_result.fieldName'}
          className="font-mono"
        />
      )

    case 'textarea':
      if (field.language) {
        return (
          <div {...box} className="min-w-0">
            <CodeEditor
              value={text}
              onChange={onChange}
              debounceMs={300}
              language={field.language}
              height="160px"
              title={field.label}
              readOnly={readOnly}
            />
          </div>
        )
      }
      return (
        <Textarea
          {...attributes}
          value={text}
          onChange={(e) => onChange(e.target.value)}
          placeholder={field.placeholder}
          rows={4}
        />
      )

    default:
      return (
        <Input
          {...attributes}
          value={text}
          onChange={(e) => onChange(e.target.value)}
          debounceMs={300}
          placeholder={field.placeholder}
        />
      )
  }
}

function stringDefault(field: ConfigField): string | undefined {
  return field.default === undefined || field.default === null ? undefined : String(field.default)
}

/** "Headers" → "header", "Query parameters" → "parameter": the add button's noun. */
function singular(label: string): string {
  const last = label.trim().split(/\s+/).pop() ?? label
  return last.toLowerCase().replace(/s$/, '')
}

function jsonText(value: unknown, field: ConfigField): string {
  if (value != null && typeof value === 'object') return JSON.stringify(value, null, 2)
  return String(value ?? field.default ?? '')
}

/** Writes the editor's JSON once it parses; emptied, the field is cleared. */
function writeJson(text: string, onChange: (value: unknown) => void) {
  if (!text.trim()) {
    onChange(undefined)
    return
  }
  try {
    onChange(JSON.parse(text))
  } catch {
    // Half-typed JSON stays in the editor until it parses.
  }
}

function DateTimeControl({
  value,
  onChange,
  ...attributes
}: ControlAttributes & { value: string; onChange: (value: unknown) => void }) {
  const minDateTime = new Date(Date.now() + 60 * 60 * 1000)
  const selectedDate = value ? new Date(value) : null

  function handleChange(date: Date | null) {
    onChange(date ? date.toISOString() : '')
  }

  return (
    <DateTimePicker
      {...attributes}
      value={selectedDate}
      minDate={minDateTime}
      onChange={handleChange}
      placeholder="Pick a date and time"
    />
  )
}

interface HiddenValuesProps {
  configSchema: ConfigSchemaSource
  data: Record<string, unknown>
  /** The field whose value hides the others: the notices sit under it. */
  controllerId: string
  onChange: (fieldId: string, value: unknown) => void
}

/**
 * The fields this one hides that still hold a value, each with Clear. The
 * value stays on the node until cleared, so switching back brings it back.
 */
export function HiddenValues({ configSchema, data, controllerId, onChange }: HiddenValuesProps) {
  const fields = configFields(configSchema)
  const held = Object.entries(fields).filter(
    ([fieldId, field]) =>
      field.showWhen?.field === controllerId &&
      !isFieldVisible(field, fields, data) &&
      hasValue(Object.hasOwn(data, fieldId) ? data[fieldId] : undefined),
  )
  if (held.length === 0) return null
  return (
    <div className="flex flex-col gap-1">
      {held.map(([fieldId, field]) => (
        <p key={fieldId} className="flex items-center gap-2 text-xs text-muted-foreground">
          <span className="min-w-0 flex-1">{field.label} isn’t used here but keeps its value.</span>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={() => onChange(fieldId, undefined)}
            aria-label={`Clear ${field.label}`}
            className="h-6 shrink-0 px-2 text-xs"
          >
            Clear
          </Button>
        </p>
      ))}
    </div>
  )
}
