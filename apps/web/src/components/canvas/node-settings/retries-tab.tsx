import type { ConfigField, NodeDefinition, StepConfig, WorkflowNode } from '@awaitstep/ir'
import {
  HTTP_SETTINGS_FIELDS,
  MAX_STEP_TIMEOUT_TEXT,
  STEP_SETTINGS_FIELDS,
  isDurableHttpRequest,
} from '@awaitstep/ir'
import { appliedStepSettings } from '@awaitstep/codegen'
import { SwitchField } from '../../ui/switch-field'
import { NodeField } from '../dynamic-fields'
import { InlineSwitch } from '../inline-switch'

interface RetriesTabProps {
  node: WorkflowNode
  definition: NodeDefinition
  kind: 'workflow' | 'script'
  onChange: (fieldId: string, value: unknown) => void
  /** Problems by field: shown under the field. */
  errors: Readonly<Record<string, string>>
}

/** What a durable template node runs with, in words: its node.json retries and timeout. */
function templateExecutionLine(config: StepConfig | undefined): string {
  if (!config) return 'Runtime defaults'
  const parts: string[] = []
  if (config.retries) parts.push(`retries ${config.retries.limit}`)
  if (config.timeout !== undefined) parts.push(`timeout ${config.timeout}`)
  return parts.join(', ')
}

/** The step settings, in the boards' shorter words. */
const LABELS: Readonly<Record<string, string>> = {
  retryLimit: 'Retries',
  retryDelay: 'Retry delay',
  backoff: 'Backoff',
  timeout: 'Timeout',
}

/** Per try: the timeout's hint, shorter than the schema's. */
const TIMEOUT_HINT = `Per try, ${MAX_STEP_TIMEOUT_TEXT} at most.`

function SettingsGrid({
  node,
  fields,
  onChange,
  errors,
}: {
  node: WorkflowNode
  fields: Record<string, ConfigField>
  onChange: (fieldId: string, value: unknown) => void
  errors: Readonly<Record<string, string>>
}) {
  return (
    <div className="grid grid-cols-2 gap-3">
      {Object.entries(fields).map(([fieldId, field]) => (
        <NodeField
          key={fieldId}
          field={field}
          value={node.data[fieldId]}
          onChange={(value) => onChange(fieldId, value)}
          label={LABELS[fieldId] ?? field.label}
          hint={fieldId === 'timeout' ? TIMEOUT_HINT : undefined}
          error={Object.hasOwn(errors, fieldId) ? errors[fieldId] : undefined}
          required
        />
      ))}
    </div>
  )
}

/**
 * The Retries tab (48g, 48i, 48j): whether the node runs as a step, and the
 * retries and timeout it runs with. A library node's retries are its
 * author's, in node.json, so they show as a line rather than fields.
 */
export function RetriesTab({ node, definition, kind, onChange, errors }: RetriesTabProps) {
  // Only a choice that differs from the kind's default is stored (Off in a workflow, On in a function).
  function handleDurableChange(checked: boolean) {
    const byDefault = isDurableHttpRequest({ data: {} }, kind)
    onChange('durable', checked === byDefault ? undefined : checked)
  }

  // A step's code is converted with the switch; a library node's data stays
  // what its template reads, so Off unsets the field rather than storing false.
  function handleInlineChange(checked: boolean) {
    if (node.type === 'step') onChange('inline', checked)
    else onChange('inline', checked ? true : undefined)
  }

  if (node.type === 'http_request') {
    const durable = isDurableHttpRequest(node, kind)
    return (
      <>
        <SwitchField
          label="Durable"
          hint="Runs as a step: it retries, times out and its reply is saved with the run."
          checked={durable}
          onCheckedChange={handleDurableChange}
        />
        {durable && (
          <SettingsGrid
            node={node}
            fields={HTTP_SETTINGS_FIELDS}
            onChange={onChange}
            errors={errors}
          />
        )}
      </>
    )
  }

  // Call Function in a workflow always runs as a step: its retries and timeout, nothing to switch.
  if (node.type === 'sub_script') {
    return (
      <SettingsGrid node={node} fields={STEP_SETTINGS_FIELDS} onChange={onChange} errors={errors} />
    )
  }

  const inline = node.data.inline === true
  const inlineSwitch = <InlineSwitch checked={inline} onChange={handleInlineChange} />

  if (node.type === 'step') {
    return (
      <>
        {inlineSwitch}
        {!inline && (
          <SettingsGrid
            node={node}
            fields={STEP_SETTINGS_FIELDS}
            onChange={onChange}
            errors={errors}
          />
        )}
      </>
    )
  }

  const applied = appliedStepSettings(node, definition.runtime, kind)
  // A config saved on the node (by the API or an older version) wins over node.json.
  const origin = node.config ? 'set on this node' : 'from node.json'
  return (
    <>
      {inlineSwitch}
      {!inline && (
        <p className="text-xs text-muted-foreground">
          {applied.config
            ? `Runs as a step: ${templateExecutionLine(applied.config)}, ${origin}.`
            : 'Runs as a step with the runtime’s default retries.'}
        </p>
      )}
    </>
  )
}
