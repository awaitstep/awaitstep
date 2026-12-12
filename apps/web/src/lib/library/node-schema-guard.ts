import type { ConfigField, OutputField } from '@awaitstep/ir'

// node.json is typed by hand and read on every keystroke (the ctx types, the
// canvas preview). Valid JSON can still hold any shape, so only fields that
// look like the schema's pass; publish reports the rest.

const CONFIG_TYPES = new Set([
  'string',
  'number',
  'boolean',
  'select',
  'multiselect',
  'secret',
  'code',
  'json',
  'expression',
  'textarea',
])
const OUTPUT_TYPES = new Set(['string', 'number', 'boolean', 'object', 'array', 'null'])

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

// No prototype: a field named `__proto__` in node.json lands as a key.
function fieldMap(): Record<string, ConfigField> {
  return Object.create(null) as Record<string, ConfigField>
}

/** The config fields with a known type; `options` kept only as a list of strings. */
export function safeConfigSchema(raw: unknown): Record<string, ConfigField> {
  if (!isRecord(raw)) return {}
  // A node's settings are tabs (`{ tab: { label, fields } }`); a node.json
  // written before tabs is one flat field map, and still previews.
  const values = Object.values(raw)
  if (values.some((value) => isRecord(value) && isRecord(value.fields))) {
    const fields = fieldMap()
    for (const tab of values) {
      if (!isRecord(tab) || !isRecord(tab.fields)) continue
      for (const [key, value] of Object.entries(tab.fields)) {
        const field = safeConfigField(key, value)
        if (field) fields[key] = field
      }
    }
    return fields
  }
  const fields = fieldMap()
  for (const [key, value] of Object.entries(raw)) {
    const field = safeConfigField(key, value)
    if (field) fields[key] = field
  }
  return fields
}

function safeConfigField(key: string, value: unknown): ConfigField | null {
  if (!isRecord(value) || typeof value.type !== 'string' || !CONFIG_TYPES.has(value.type))
    return null
  const options =
    Array.isArray(value.options) && value.options.every((o) => typeof o === 'string')
      ? (value.options as string[])
      : undefined
  const showWhen =
    isRecord(value.showWhen) &&
    typeof value.showWhen.field === 'string' &&
    Array.isArray(value.showWhen.in)
      ? { field: value.showWhen.field, in: value.showWhen.in }
      : undefined
  return {
    type: value.type,
    label: typeof value.label === 'string' ? value.label : key,
    ...(typeof value.description === 'string' && { description: value.description }),
    ...(value.required === true && { required: true }),
    ...('default' in value && { default: value.default }),
    ...(typeof value.placeholder === 'string' && { placeholder: value.placeholder }),
    ...((value.language === 'sql' || value.language === 'json') && { language: value.language }),
    ...(value.flatObject === true && { flatObject: true }),
    ...(showWhen && { showWhen }),
    ...(options && { options }),
    ...(typeof value.control === 'string' && { control: value.control }),
    ...(typeof value.envVarName === 'string' && { envVarName: value.envVarName }),
    ...(isRecord(value.validation) && { validation: value.validation }),
  } as ConfigField
}

/** The output fields with a known type, nested `items` and `properties` checked the same way. */
export function safeOutputSchema(raw: unknown): Record<string, OutputField> {
  if (!isRecord(raw)) return {}
  const fields: Record<string, OutputField> = {}
  for (const [key, value] of Object.entries(raw)) {
    const field = safeOutputField(value)
    if (field) fields[key] = field
  }
  return fields
}

function safeOutputField(value: unknown): OutputField | null {
  if (!isRecord(value) || typeof value.type !== 'string' || !OUTPUT_TYPES.has(value.type)) {
    return null
  }
  const items = value.items === undefined ? undefined : safeOutputField(value.items)
  return {
    type: value.type,
    ...(typeof value.description === 'string' && { description: value.description }),
    ...(value.nullable === true && { nullable: true }),
    ...(items && { items }),
    ...(isRecord(value.properties) && { properties: safeOutputSchema(value.properties) }),
  } as OutputField
}
