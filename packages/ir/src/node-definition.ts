export type FieldType =
  | 'string'
  | 'number'
  | 'boolean'
  | 'select'
  | 'multiselect'
  | 'secret'
  | 'code'
  | 'json'
  | 'expression'
  | 'textarea'
  | 'callTarget'
  | 'callInputs'

/** The languages a text field can say it holds: the editor highlights it. */
export type FieldLanguage = 'sql' | 'json'

/** When a field shows: another field's value is one of `in`. */
export interface FieldShowWhen {
  /** The field whose value decides whether this one shows. */
  field: string
  /** The values that show it. */
  in: unknown[]
}

export interface FieldValidation {
  min?: number
  max?: number
  minLength?: number
  maxLength?: number
  pattern?: string
  format?: 'email' | 'url' | 'uuid' | 'date' | 'date-time' | 'duration'
}

/** What a call node's target field picks: another workflow, or a function. */
export type CallTargetArtifact = 'workflow' | 'script'

/** One known key of a `json` field's object, drawn as its own input (`cf.binding`). */
export interface ConfigFieldKey {
  label: string
  description?: string
  placeholder?: string
}

export interface ConfigField {
  type: FieldType
  label: string
  description?: string
  required?: boolean
  default?: unknown
  placeholder?: string
  /** What a text field's text is written in: the editor highlights it. The value stays plain text. */
  language?: FieldLanguage
  /**
   * A `json` field holding an object of plain key–value pairs (headers, query
   * parameters), so a control can draw it as rows rather than raw JSON.
   */
  flatObject?: boolean
  /** Shows only while another field's value is one of `in`. */
  showWhen?: FieldShowWhen
  options?: string[]
  /**
   * A control an installed web extension draws this field with, by name (its
   * `node.controls` slot). The value it holds is still of the field's `type`;
   * where no extension has the control, the field is drawn by its `type`.
   */
  control?: string
  envVarName?: string
  validation?: FieldValidation
  /**
   * A `callTarget` field: what it picks. Its value is where the target is
   * deployed (`awaitstep` or `cloudflare`); the control also writes the
   * picked id (`workflowId` / `scriptId`) or the typed Cloudflare names
   * (`params.cf`).
   */
  targetKind?: CallTargetArtifact
  /**
   * A `callInputs` field: the code field it stands in for (`input`, `body`).
   * When the picked target declares inputs, its value (one entry per input,
   * a literal or a `{{ }}` expression) is sent instead of that field's code.
   */
  codeField?: string
  /**
   * A `json` field whose object has known keys, by dotted path into it: each
   * is drawn as its own text input, and keys not listed keep their values.
   */
  keys?: Record<string, ConfigFieldKey>
}

/** One tab of a node's settings: a label and the fields it holds, in order. */
export interface ConfigTab {
  label: string
  fields: Record<string, ConfigField>
  /**
   * Shown only where the node is in a workflow: a Function does not sleep or wait. Built-in
   * nodes only: a node bundle can't set it, as its requirements and code don't follow placement.
   */
  workflowOnly?: boolean
}

/**
 * A node's settings, by tab id in display order. Field names stay unique
 * across a node's tabs, so saved node data stays one flat list of values.
 */
export type ConfigSchema = Record<string, ConfigTab>

export type OutputFieldType = 'string' | 'number' | 'boolean' | 'object' | 'array' | 'null'

export interface OutputField {
  type: OutputFieldType
  description?: string
  nullable?: boolean
  items?: OutputField
  properties?: Record<string, OutputField>
}

export type Category =
  | 'Payments'
  | 'Email'
  | 'Messaging'
  | 'Database'
  | 'Storage'
  | 'AI'
  | 'Authentication'
  | 'HTTP'
  | 'Scheduling'
  | 'Notifications'
  | 'Data'
  | 'Utilities'
  | 'Control Flow'
  | 'Internal'
  | 'CRM'
  | 'Analytics'
  | 'Developer Tools'
  | 'Project Management'
  | 'E-commerce'
  | 'Customer Support'
  | 'Forms'

/** Provider id; providers register their own ids, so the shared type stays open. */
export type Provider = string

export interface RuntimeHints {
  defaultTimeout?: string
  defaultRetries?: number
  idempotent?: boolean
  streaming?: boolean
}

export interface NodeDefinition {
  id: string
  name: string
  version: string
  description: string
  category: Category
  tags?: string[]
  icon?: string
  docsUrl?: string
  author: string
  license: string

  configSchema: ConfigSchema
  outputSchema: Record<string, OutputField>
  providers: Provider[]

  dependencies?: Record<string, string>
  runtime?: RuntimeHints

  deprecated?: boolean
  deprecationMessage?: string
  replacedBy?: string
}
