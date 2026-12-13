import { useId } from 'react'
import type { ConfigSchemaSource, WorkflowNode } from '@awaitstep/ir'
import { configFields } from '@awaitstep/ir'
import { FormField } from '../../ui/form-field'
import { Input } from '../../ui/input'
import { InputGroup } from '../../ui/input-group'
import { Select } from '../../ui/select'
import { HiddenValues } from '../dynamic-fields'

interface HttpRequestTabProps {
  node: WorkflowNode
  schema: ConfigSchemaSource
  onChange: (fieldId: string, value: unknown) => void
  /** Problems by field: the URL's shows under it. */
  errors: Readonly<Record<string, string>>
}

/**
 * An HTTP request's Request tab (48g): the method and URL in one box. A
 * method that sends no body hides the Body tab; a body it still holds can be
 * cleared from here.
 */
export function HttpRequestTab({ node, schema, onChange, errors }: HttpRequestTabProps) {
  const urlId = useId()
  const fields = configFields(schema)
  const methodField = fields.method
  const urlField = fields.url
  const method = String(node.data.method ?? methodField?.default ?? 'GET')

  function handleMethodChange(value: string) {
    onChange('method', value)
  }

  function handleUrlChange(event: React.ChangeEvent<HTMLInputElement>) {
    onChange('url', event.target.value)
  }

  return (
    <div className="flex flex-col gap-2">
      <FormField
        label="Method and URL"
        id={urlId}
        required
        error={Object.hasOwn(errors, 'url') ? errors.url : undefined}
      >
        <InputGroup
          prefix={
            <Select
              aria-label="Method"
              value={method}
              onValueChange={handleMethodChange}
              options={(methodField?.options ?? []).map((option) => ({
                value: option,
                label: option,
              }))}
              className="h-full rounded-none border-0 font-mono text-xs font-semibold text-status-success focus:ring-0"
            />
          }
        >
          <Input
            value={String(node.data.url ?? '')}
            onChange={handleUrlChange}
            debounceMs={300}
            placeholder={urlField?.placeholder}
            className="font-mono"
          />
        </InputGroup>
      </FormField>
      <HiddenValues
        configSchema={schema}
        data={node.data}
        controllerId="method"
        onChange={onChange}
      />
    </div>
  )
}
