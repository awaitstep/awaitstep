// The one place a node's tabs and field visibility are decided. The canvas,
// Code, save, deploy and codegen all read these functions, so a field that
// does not apply is hidden everywhere it would otherwise be shown, required
// or generated.

import type { ConfigField, ConfigSchema, ConfigTab, NodeDefinition } from './node-definition.js'
import { MAX_STEP_RETRIES } from './ceilings.js'
import { DEFAULT_STEP_TIMEOUT_HINT, MAX_STEP_TIMEOUT_TEXT } from './workflow-rules.js'

/** A node's settings, before tabs: one flat field map. Reads as one tab. */
export type LegacyConfigSchema = Record<string, ConfigField>

/** Anything carrying a configSchema, a schema itself, or a pre-tabs flat map. */
export type ConfigSchemaSource =
  Pick<NodeDefinition, 'configSchema'> | ConfigSchema | LegacyConfigSchema | undefined

export interface ConfigTabEntry {
  id: string
  label: string
  fields: Record<string, ConfigField>
  /** Shown only where the node is in a workflow. */
  workflowOnly?: boolean
}

/** The tab a pre-tabs schema is read as: one tab, so old definitions still load. */
export const LEGACY_TAB_ID = 'config'

/** The tabs these rules add after a node's own. Their fields are drawn from step settings. */
export const RETRIES_TAB_ID = 'retries'
export const OUTPUT_TAB_ID = 'output'
export const RESERVED_TAB_IDS: readonly string[] = [RETRIES_TAB_ID, OUTPUT_TAB_ID]

/**
 * The retry policy and timeout a step's data carries. They are step settings,
 * not a node's declared fields: the Retries tab draws them, and the current
 * panel reads them here.
 */
export const STEP_SETTINGS_FIELDS: Record<string, ConfigField> = {
  retryLimit: {
    type: 'number',
    label: 'Retry limit',
    default: 2,
    placeholder: '2',
    validation: { min: 0, max: MAX_STEP_RETRIES },
  },
  retryDelay: {
    type: 'string',
    label: 'Retry delay',
    default: '5 seconds',
    placeholder: '5 seconds',
    validation: { format: 'duration' },
  },
  backoff: {
    type: 'select',
    label: 'Backoff',
    default: 'exponential',
    options: ['exponential', 'linear', 'constant'],
  },
  timeout: {
    type: 'string',
    label: 'Timeout',
    placeholder: DEFAULT_STEP_TIMEOUT_HINT,
    description: `Per-attempt timeout, at most ${MAX_STEP_TIMEOUT_TEXT}.`,
    validation: { format: 'duration' },
  },
}

/** An HTTP request's step settings: the retry count and the timeout. */
export const HTTP_SETTINGS_FIELDS: Record<string, ConfigField> = {
  retryLimit: STEP_SETTINGS_FIELDS.retryLimit!,
  timeout: STEP_SETTINGS_FIELDS.timeout!,
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

/**
 * An empty field map with no prototype. Field names come from node.json, so a
 * field called `__proto__` must land as a key rather than replace the map's
 * prototype, and a name like `toString` must not read an inherited method.
 */
function fieldMap(): Record<string, ConfigField> {
  return Object.create(null) as Record<string, ConfigField>
}

/** A value shaped like a `ConfigField`: the pre-tabs schema's shape. */
function isConfigField(value: unknown): value is ConfigField {
  return isRecord(value) && typeof value.type === 'string'
}

/** A value shaped like a tab: a label and a field map. */
function isConfigTab(value: unknown): value is ConfigTab {
  return isRecord(value) && isRecord(value.fields)
}

function schemaOf(source: ConfigSchemaSource): unknown {
  if (source === undefined) return undefined
  if (typeof source === 'object' && source !== null && 'configSchema' in source) {
    const raw = (source as Pick<NodeDefinition, 'configSchema'>).configSchema
    // A flat schema may declare a field called `configSchema`; it is a field,
    // not a definition, so the map itself is the schema.
    if (!isConfigField(raw)) return raw
  }
  return source
}

/**
 * A node's tabs in display order. A flat schema — a custom node saved before
 * tabs, still in a dev database — reads as one tab, so it loads unchanged.
 */
export function configTabs(source: ConfigSchemaSource): ConfigTabEntry[] {
  const raw = schemaOf(source)
  if (!isRecord(raw)) return []
  const entries = Object.entries(raw)
  if (entries.length === 0) return []
  // A tab is recognised before a flat field, so a newer tab carrying its own
  // metadata still reads as a tab.
  if (entries.some(([, value]) => isConfigTab(value))) {
    const tabs: ConfigTabEntry[] = []
    for (const [id, value] of entries) {
      if (!isConfigTab(value)) continue
      const label = typeof value.label === 'string' && value.label.trim() !== '' ? value.label : id
      tabs.push({
        id,
        label,
        fields: value.fields,
        ...(value.workflowOnly === true && { workflowOnly: true }),
      })
    }
    return tabs
  }
  // A flat schema has fields where a tab would have a `fields` map.
  const fields = fieldMap()
  for (const [id, value] of entries) {
    if (isConfigField(value)) fields[id] = value
  }
  return [{ id: LEGACY_TAB_ID, label: 'Settings', fields }]
}

/**
 * Every field a node declares, across its tabs, in tab and then field order.
 * Field names are unique across tabs, so this is the node's one flat list.
 */
export function configFields(source: ConfigSchemaSource): Record<string, ConfigField> {
  const fields = fieldMap()
  for (const tab of configTabs(source)) {
    for (const [id, field] of Object.entries(tab.fields)) fields[id] = field
  }
  return fields
}

/**
 * Whether a field shows for a node's data: its `showWhen` field holds one of
 * the listed values, or — when unset — that field's own default. A condition
 * naming a field that does not exist hides the field; validation refuses
 * such a definition, so it is only a guard for data saved before it.
 */
export function isFieldVisible(
  field: ConfigField,
  fields: Readonly<Record<string, ConfigField>>,
  data: Readonly<Record<string, unknown>>,
): boolean {
  const showWhen = field.showWhen
  if (!showWhen) return true
  const other = Object.hasOwn(fields, showWhen.field) ? fields[showWhen.field] : undefined
  if (!other) return false
  const value = Object.hasOwn(data, showWhen.field) ? data[showWhen.field] : other.default
  // Only a multiselect holds a list; a list in any other field matches nothing.
  // Its entries are looked up in a set, so a long list costs one pass.
  if (Array.isArray(value)) {
    if (other.type !== 'multiselect') return false
    const shown = new Set(showWhen.in)
    return value.some((entry) => shown.has(entry))
  }
  return showWhen.in.includes(value)
}

/**
 * A `configSchema` as a parser accepts it: a pre-tabs flat field map becomes
 * one tab, so a custom node saved in a dev database still loads and a stored
 * bundle still parses. A schema already grouped into tabs comes back as is.
 */
export function normalizeConfigSchema(raw: unknown): unknown {
  if (!isRecord(raw)) return raw
  const entries = Object.entries(raw)
  if (entries.length === 0) return raw
  if (entries.some(([, value]) => isConfigTab(value))) return raw
  if (!entries.some(([, value]) => isConfigField(value))) return raw
  const fields = fieldMap()
  for (const [id, value] of entries) {
    if (isConfigField(value)) fields[id] = value
  }
  return { [LEGACY_TAB_ID]: { label: 'Settings', fields } }
}

function isPlainObject(value: unknown): boolean {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

/** Whether a call node names its target on the Cloudflare side: its `callTarget` field says so. */
function callsCloudflare(
  fields: Readonly<Record<string, ConfigField>>,
  data: Readonly<Record<string, unknown>>,
): boolean {
  const side = Object.entries(fields).find(([, field]) => field.type === 'callTarget')?.[0]
  return side !== undefined && Object.hasOwn(data, side) && data[side] === 'cloudflare'
}

/**
 * Whether a field shows, its `showWhen` and a call's inputs both read: a
 * `callInputs` field is for a target picked on AwaitStep, so it hides on the
 * Cloudflare side; once it holds inputs it is what the call sends, and the
 * code field it stands in for hides (kept on the node, unused, as any hidden
 * value). Codegen, the checks, the readers and the panel all go by this.
 */
function fieldShows(
  id: string,
  field: ConfigField,
  fields: Readonly<Record<string, ConfigField>>,
  data: Readonly<Record<string, unknown>>,
): boolean {
  if (!isFieldVisible(field, fields, data)) return false
  if (field.type === 'callInputs') return !callsCloudflare(fields, data)
  for (const [otherId, other] of Object.entries(fields)) {
    if (other.type !== 'callInputs' || other.codeField !== id) continue
    const inUse =
      isPlainObject(Object.hasOwn(data, otherId) ? data[otherId] : undefined) &&
      isFieldVisible(other, fields, data) &&
      !callsCloudflare(fields, data)
    if (inUse) return false
  }
  return true
}

/**
 * The node's fields that show for this data, in their declared order. Placed
 * in a function (`options.kind`), the fields of its workflow-only tabs never show.
 */
export function visibleFields(
  source: ConfigSchemaSource,
  data: Readonly<Record<string, unknown>>,
  options: { kind?: NodeTabKind } = {},
): Record<string, ConfigField> {
  const fields = configFields(source)
  const hidden = new Set(
    options.kind === 'function'
      ? configTabs(source).flatMap((tab) => (tab.workflowOnly ? Object.keys(tab.fields) : []))
      : [],
  )
  const visible = fieldMap()
  for (const [id, field] of Object.entries(fields)) {
    if (!hidden.has(id) && fieldShows(id, field, fields, data)) visible[id] = field
  }
  return visible
}

/**
 * What a field that other fields' visibility depends on must hold, when its
 * stored value is not that: one of its options for a select, true or false
 * for a boolean. `null` when the value fits (or the field is no such control).
 */
export function controlValueRule(field: ConfigField, value: unknown): string | null {
  if (field.type === 'select' && field.options) {
    return field.options.includes(value as string) ? null : `use one of ${field.options.join(', ')}`
  }
  if (field.type === 'boolean') return typeof value === 'boolean' ? null : 'use true or false'
  return null
}

/**
 * The fields another field's `showWhen` watches whose stored value is not of
 * their own kind (see `controlValueRule`), as field ids in schema order. Any
 * other value would be read one way by visibility and another by the code
 * that runs it: a lowercase `"post"` hides Body, so the body is not sent.
 */
export function invalidControlFields(
  source: ConfigSchemaSource,
  data: Readonly<Record<string, unknown>>,
): string[] {
  const fields = configFields(source)
  const controls = new Set<string>()
  for (const field of Object.values(fields)) {
    if (field.showWhen && Object.hasOwn(fields, field.showWhen.field)) {
      controls.add(field.showWhen.field)
    }
  }
  return [...controls].filter((id) => {
    const value = Object.hasOwn(data, id) ? data[id] : undefined
    if (value === undefined || value === null) return false
    return controlValueRule(fields[id]!, value) !== null
  })
}

/** The node's declared fields that its data hides, for skipping unused values. */
export function hiddenFields(
  source: ConfigSchemaSource,
  data: Readonly<Record<string, unknown>>,
): Set<string> {
  const declared = configFields(source)
  const visible = visibleFields(source, data)
  return new Set(Object.keys(declared).filter((id) => !Object.hasOwn(visible, id)))
}

/** Where a node sits: only a function can return the value. */
export type NodeTabKind = 'workflow' | 'function'

export type NodeTabRole = 'fields' | 'retries' | 'output'

export interface NodeTab {
  id: string
  label: string
  fields: Record<string, ConfigField>
  /** `fields` for a tab the node declares, otherwise one these rules add. */
  role: NodeTabRole
  /** On the Output tab: only a function offers "Return this value". */
  returnable?: boolean
}

export interface NodeTabsOptions {
  /** Where the node is placed. An Output tab is returnable only in a function. */
  kind?: NodeTabKind
  /** The node runs as a durable step: Retries is added. */
  retries?: boolean
  /** A later step reads this node's value: Output is added. */
  output?: boolean
}

/**
 * The tabs a node's settings show: its own tabs with the ones whose fields
 * all hide dropped (and in a function, the workflow-only ones), then Retries and Output. A tab with no declared fields is
 * one a feature draws itself (a branch's paths), so it stays.
 * `options.retries` and `options.output` say whether the node runs as a step
 * and whether a later step reads its value, which the graph decides.
 */
export function nodeTabs(
  source: ConfigSchemaSource,
  data: Readonly<Record<string, unknown>>,
  options: NodeTabsOptions = {},
): NodeTab[] {
  if (!source) return []
  const fields = configFields(source)
  const tabs: NodeTab[] = []
  for (const tab of configTabs(source)) {
    // A Function never sleeps or waits: what is only about that is not shown there.
    if (tab.workflowOnly && options.kind === 'function') continue
    const visible = fieldMap()
    for (const [id, field] of Object.entries(tab.fields)) {
      if (fieldShows(id, field, fields, data)) visible[id] = field
    }
    if (Object.keys(tab.fields).length > 0 && Object.keys(visible).length === 0) continue
    tabs.push({ id: tab.id, label: tab.label, fields: visible, role: 'fields' })
  }
  if (options.retries) {
    tabs.push({ id: RETRIES_TAB_ID, label: 'Retries', fields: {}, role: 'retries' })
  }
  if (options.output) {
    tabs.push({
      id: OUTPUT_TAB_ID,
      label: 'Output',
      fields: {},
      role: 'output',
      returnable: options.kind === 'function',
    })
  }
  return tabs
}
