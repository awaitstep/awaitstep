import { useMemo, useState, type ReactNode } from 'react'
import { useQuery } from '@tanstack/react-query'
import { X } from 'lucide-react'
import { savedCallInputs, type ConfigField, type TriggerInput } from '@awaitstep/ir'
import { Button } from '../ui/button'
import { FieldGroup, FormField } from '../ui/form-field'
import { Input } from '../ui/input'
import { SegmentedChoice } from '../ui/segmented-choice'
import { useQueries } from '../../contexts/api-client-context'
import { callTargetKind, callTargetSide, pickedId } from '../../lib/canvas/call-target'
import {
  callInputsMode,
  callInputsModeWrites,
  checkCallInputs,
  inputHint,
  inputPlaceholder,
  inputText,
  inputValue,
  isRequiredInput,
  withInput,
  type CallInputsMode,
} from '../../lib/canvas/call-inputs'
import { useWorkflowStore } from '../../stores/workflow-store'

const NO_INPUTS: TriggerInput[] = []

const MODES: { value: CallInputsMode; label: string }[] = [
  { value: 'form', label: 'One per input' },
  { value: 'code', label: 'Code' },
]

interface CallInputsFieldProps {
  field: ConfigField
  nodeType: string
  data: Record<string, unknown>
  onChange: (fieldId: string, value: unknown) => void
  readOnly?: boolean
  /** A save's or an expression's problem in the inputs, said above them. */
  error?: string
  /** Draws the code field the inputs stand in for (`input`, `body`). */
  drawCode: () => ReactNode
}

/**
 * A call's inputs: one row per input the picked target declares, each a
 * literal or a `{{ }}` expression, checked against the input's rules. A
 * target that declares none, a Cloudflare target, or a call written as code
 * keeps the one code field. Inputs already set stay drawn whatever the
 * target, since they are what the call sends.
 */
export function CallInputsField({
  field,
  nodeType,
  data,
  onChange,
  readOnly = false,
  error,
  drawCode,
}: CallInputsFieldProps) {
  const queries = useQueries()
  const workflowId = useWorkflowStore((s) => s.workflowId)
  const saved = workflowId !== null && workflowId !== 'new'
  const codeField = field.codeField ?? ''
  const picked = callTargetSide(data) === 'awaitstep' ? pickedId(nodeType, data) : ''

  // Read once a target is picked: what its current version takes.
  const read = useQuery({
    ...queries.itemPage.callInputs(saved ? workflowId : '', callTargetKind(nodeType), picked),
    enabled: saved && picked !== '',
  })
  const declared = read.data?.inputs ?? NO_INPUTS
  const inputs = savedCallInputs(data)

  if (picked !== '' && saved && read.isPending) {
    return <p className="text-xs text-muted-foreground">Loading the inputs it takes…</p>
  }
  if (declared.length === 0 && !inputs) return drawCode()

  const mode = callInputsMode(data, codeField)

  function handleModeChange(next: CallInputsMode) {
    for (const [fieldId, value] of callInputsModeWrites(data, codeField, next)) {
      onChange(fieldId, value)
    }
  }

  return (
    <div className="flex flex-col gap-4">
      <FieldGroup legend={field.label} error={error}>
        <SegmentedChoice
          label={`Set ${field.label.toLowerCase()} as`}
          options={MODES}
          value={mode}
          onChange={handleModeChange}
        />
      </FieldGroup>
      {mode === 'code' ? (
        drawCode()
      ) : (
        <InputRows
          declared={declared}
          inputs={inputs ?? {}}
          onChange={onChange}
          readOnly={readOnly}
          description={field.description}
        />
      )}
    </div>
  )
}

function InputRows({
  declared,
  inputs,
  onChange,
  readOnly,
  description,
}: {
  declared: TriggerInput[]
  inputs: Record<string, unknown>
  onChange: (fieldId: string, value: unknown) => void
  readOnly: boolean
  description?: string
}) {
  // Judged again only when what is set, or what it takes, changes.
  const check = useMemo(() => checkCallInputs(inputs, declared), [inputs, declared])

  function write(name: string, value: unknown) {
    onChange('inputs', withInput(inputs, name, value))
  }

  return (
    <fieldset disabled={readOnly} className="flex min-w-0 flex-col gap-4">
      {description && <p className="text-xs text-muted-foreground">{description}</p>}
      {declared.map((input) => (
        <DeclaredInput
          key={input.name}
          input={input}
          value={inputs[input.name]}
          error={check.byName[input.name]}
          onWrite={write}
        />
      ))}
      {check.unknown.map((name) => (
        <ExtraInput
          key={name}
          name={name}
          value={inputs[name]}
          // A target that declares nothing takes whatever it is sent.
          flagged={declared.length > 0}
          onWrite={write}
        />
      ))}
    </fieldset>
  )
}

function DeclaredInput({
  input,
  value,
  error,
  onWrite,
}: {
  input: TriggerInput
  value: unknown
  error?: string
  onWrite: (name: string, value: unknown) => void
}) {
  const required = isRequiredInput(input)
  // The text as typed while editing: a number or JSON is shown as saved only once the box is left,
  // so `1.0` on its way to `1.05` isn't rewritten to `1` under the cursor.
  const [draft, setDraft] = useState<string | null>(null)
  const placeholder = inputPlaceholder(input)

  // The debounced write runs with the latest render's handler, so another input typed meanwhile is kept.
  function handleChange(event: React.ChangeEvent<HTMLInputElement>) {
    setDraft(event.target.value)
    onWrite(input.name, inputValue(event.target.value, input))
  }

  function handleBlur() {
    setDraft(null)
  }

  return (
    <FormField
      label={<span className="font-mono">{input.name}</span>}
      hint={inputHint(input)}
      error={error}
      required={required}
      optional={!required}
    >
      <Input
        value={draft ?? inputText(value)}
        onChange={handleChange}
        onBlur={handleBlur}
        debounceMs={300}
        placeholder={placeholder}
        className="font-mono"
      />
    </FormField>
  )
}

function ExtraInput({
  name,
  value,
  flagged,
  onWrite,
}: {
  name: string
  value: unknown
  flagged: boolean
  onWrite: (name: string, value: unknown) => void
}) {
  const error = flagged ? 'Not an input it takes' : undefined

  function handleRemove() {
    onWrite(name, undefined)
  }

  return (
    <div className="flex items-start gap-2">
      <div className="min-w-0 flex-1">
        <FormField label={<span className="font-mono">{name}</span>} error={error}>
          <Input value={inputText(value)} readOnly className="font-mono" />
        </FormField>
      </div>
      <Button
        type="button"
        variant="ghost"
        size="icon"
        onClick={handleRemove}
        aria-label={`Remove ${name}`}
        title={`Remove ${name}`}
        className="mt-6 size-8 shrink-0"
      >
        <X className="size-3.5" aria-hidden="true" />
      </Button>
    </div>
  )
}
