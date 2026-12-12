import { useId, useState } from 'react'
import { configFields, HTTP_SETTINGS_FIELDS, visibleFields } from '@awaitstep/ir'
import type { ConfigField, ConfigSchemaSource, WorkflowNode } from '@awaitstep/ir'
import { FormField } from '../ui/form-field'
import {
  SegmentedTab,
  SegmentedTabList,
  SegmentedTabPanel,
  SegmentedTabs,
} from '../ui/segmented-tabs'
import { Switch } from '../ui/switch'
import { FieldRenderer, fieldTakesId } from './dynamic-fields'

/** The execution fields the durable section lays out as a pair. */
const DURABLE_FIELDS = ['retryLimit', 'timeout'] as const

interface HttpRequestFieldsProps {
  node: WorkflowNode
  /** The HTTP node's tabs: method, url, headers, queryParams and body. */
  schema: ConfigSchemaSource
  onChange: (fieldId: string, value: unknown) => void
  readOnly?: boolean
}

/**
 * An HTTP node's body: the target, then the parts of the request in tabs so the
 * panel does not grow a code editor per field. The Body tab appears only for a
 * method that sends one, as its `showWhen` says. The request runs without a
 * step unless the node is marked durable.
 */
export function HttpRequestFields({
  node,
  schema,
  onChange,
  readOnly = false,
}: HttpRequestFieldsProps) {
  const idBase = useId()
  const durableId = `${idBase}-durable`
  const [tab, setTab] = useState('headers')
  const fields = configFields(schema)
  // What shows for this method: a GET's Body is hidden, so its tab is too.
  const visible = visibleFields(schema, node.data)
  const bodyAllowed = Object.hasOwn(visible, 'body')
  // A method that cannot carry a body leaves that tab hidden; do not open it.
  const activeTab = !bodyAllowed && tab === 'body' ? 'headers' : tab
  const durable = node.data.durable === true
  const { method: methodField, url: urlField } = fields

  function handleDurableChange(checked: boolean) {
    onChange('durable', checked)
  }

  return (
    <div className="space-y-4">
      {methodField && (
        <FormField
          label={methodField.label}
          required={methodField.required}
          id={`${idBase}-method`}
        >
          <FieldRenderer
            id={`${idBase}-method`}
            field={methodField}
            value={node.data.method}
            onChange={(value) => onChange('method', value)}
            readOnly={readOnly}
          />
        </FormField>
      )}

      {urlField && (
        <FormField label={urlField.label} required={urlField.required} id={`${idBase}-url`}>
          <FieldRenderer
            id={`${idBase}-url`}
            field={urlField}
            value={node.data.url}
            onChange={(value) => onChange('url', value)}
            readOnly={readOnly}
          />
        </FormField>
      )}

      <SegmentedTabs value={activeTab} onValueChange={setTab}>
        <SegmentedTabList aria-label="Request part">
          <SegmentedTab value="headers">Headers</SegmentedTab>
          <SegmentedTab value="query">Query</SegmentedTab>
          {bodyAllowed && <SegmentedTab value="body">Body</SegmentedTab>}
        </SegmentedTabList>
        <SegmentedTabPanel value="headers" className="pt-3">
          <RequestPart
            field={fields.headers}
            value={node.data.headers}
            onChange={(value) => onChange('headers', value)}
            readOnly={readOnly}
          />
        </SegmentedTabPanel>
        <SegmentedTabPanel value="query" className="pt-3">
          <RequestPart
            field={fields.queryParams}
            value={node.data.queryParams}
            onChange={(value) => onChange('queryParams', value)}
            readOnly={readOnly}
          />
        </SegmentedTabPanel>
        {bodyAllowed && (
          <SegmentedTabPanel value="body" className="pt-3">
            <RequestPart
              field={fields.body}
              value={node.data.body}
              onChange={(value) => onChange('body', value)}
              readOnly={readOnly}
            />
          </SegmentedTabPanel>
        )}
      </SegmentedTabs>

      <div className="flex items-center gap-2.5">
        <Switch
          id={durableId}
          checked={durable}
          onCheckedChange={handleDurableChange}
          label="Durable"
        />
        <label htmlFor={durableId} className="min-w-0 cursor-pointer">
          <div className="text-xs text-foreground">Durable</div>
          <div className="text-2xs text-muted-foreground/60">
            Runs inside a step: retries, a timeout, and a workflow can resume it. Off, it is a plain
            request.
          </div>
        </label>
      </div>

      {durable && (
        <div className="grid grid-cols-2 gap-2.5">
          {DURABLE_FIELDS.map((fieldId) => {
            const field = fields[fieldId] ?? HTTP_SETTINGS_FIELDS[fieldId]
            if (!field) return null
            const controlId = fieldTakesId(field) ? `${idBase}-${fieldId}` : undefined
            return (
              <FormField key={fieldId} label={field.label} id={controlId} hint={field.description}>
                <FieldRenderer
                  id={controlId}
                  field={field}
                  value={node.data[fieldId]}
                  onChange={(value) => onChange(fieldId, value)}
                  readOnly={readOnly}
                />
              </FormField>
            )
          })}
        </div>
      )}
    </div>
  )
}

/** One request part's control, with the schema's hint under it. */
function RequestPart({
  field,
  value,
  onChange,
  readOnly,
}: {
  field: ConfigField | undefined
  value: unknown
  onChange: (value: unknown) => void
  readOnly?: boolean
}) {
  if (!field) return null
  return (
    <FormField label={field.label} hint={field.description}>
      <FieldRenderer field={field} value={value} onChange={onChange} readOnly={readOnly} />
    </FormField>
  )
}
