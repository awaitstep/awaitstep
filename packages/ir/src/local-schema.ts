import type { ConfigField, NodeDefinition } from './node-definition.js'
import { configFields } from './field-visibility.js'

/**
 * JSON Schemas for the local graph file, so an editor completes and checks a
 * node's inputs with no instance in reach. They describe what a definition
 * says and no more: a value the instance would take is never refused here, so
 * anything a definition leaves open (extra keys, a `json` field, a text field)
 * stays open. `{{ … }}` is accepted wherever a value of another kind goes.
 */
export type JsonSchema = { [key: string]: unknown }

const EXPRESSION: JsonSchema = { type: 'string', pattern: '\\{\\{[\\s\\S]*\\}\\}' }

const NOT_FILLED_IN: JsonSchema = { enum: [null, ''] }

function valueSchema(field: ConfigField): JsonSchema | null {
  const { validation } = field
  switch (field.type) {
    case 'number':
      return {
        type: 'number',
        ...(validation?.min !== undefined && { minimum: validation.min }),
        ...(validation?.max !== undefined && { maximum: validation.max }),
      }
    case 'boolean':
      return { type: 'boolean' }
    case 'select':
      return field.options?.length ? { enum: [...field.options] } : null
    case 'multiselect':
      return {
        type: 'array',
        ...(field.options?.length && { items: { enum: [...field.options] } }),
      }
    default:
      // Text of any kind, json, and types a newer definition may bring: left open.
      return null
  }
}

/**
 * A secret is kept as a variable, never as an input: the file must not hold or
 * demand one. A node's `code` is a file of its own beside the graph file.
 */
const isInput = (key: string, field: ConfigField) => field.type !== 'secret' && key !== 'code'

/** The schema of one node's `inputs`, from its definition. */
export function nodeInputsSchema(definition: NodeDefinition): JsonSchema {
  const fields = configFields(definition.configSchema)
  const properties: Record<string, JsonSchema> = {}
  const required: string[] = []
  const when: JsonSchema[] = []
  for (const [key, field] of Object.entries(fields)) {
    if (!isInput(key, field)) continue
    const value = valueSchema(field)
    const description = [field.label, field.description].filter(Boolean).join(': ')
    properties[key] = {
      ...(description && { description }),
      ...(field.default !== undefined && { default: field.default }),
      // An option is checked exactly; other kinds also take any text, since a saved value can
      // be a number or a switch written as text. Nothing chosen (null, or an option left
      // empty) is not a wrong value: the instance counts it as not filled in.
      ...(value && {
        anyOf: [value, field.type === 'select' ? EXPRESSION : { type: 'string' }, NOT_FILLED_IN],
      }),
    }
    // Only what the instance would also ask for: nothing with a default or a variable behind it.
    if (!field.required || field.default !== undefined || field.envVarName) continue
    const shown = field.showWhen
    if (!shown) required.push(key)
    else if (Object.hasOwn(fields, shown.field) && fields[shown.field]!.default === undefined) {
      when.push({
        if: { properties: { [shown.field]: { enum: [...shown.in] } }, required: [shown.field] },
        then: { required: [key] },
      })
    }
  }
  return {
    type: 'object',
    properties,
    ...(required.length > 0 && { required }),
    ...(when.length > 0 && { allOf: when }),
  }
}

const TEXT: JsonSchema = { type: 'string' }

function nodeSchema(definitions: readonly NodeDefinition[]): JsonSchema {
  const kinds = [...definitions].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
  return {
    type: 'object',
    required: ['id', 'type', 'name'],
    properties: {
      $schema: TEXT,
      id: TEXT,
      type: {
        ...TEXT,
        description: 'The kind of node: a built-in kind or an installed node’s id',
      },
      name: TEXT,
      version: TEXT,
      provider: TEXT,
      code: { ...TEXT, description: 'The file holding a step’s code' },
      inputs: { type: 'object' },
    },
    allOf: kinds.map((definition) => ({
      if: { properties: { type: { const: definition.id } }, required: ['type'] },
      then: { properties: { inputs: nodeInputsSchema(definition) } },
    })),
  }
}

/**
 * The schema of a node's own file (`nodes/<id>.json`), knowing the inputs of
 * each node kind given. A node of a kind it was not given is not checked.
 */
export function nodeFileSchema(definitions: readonly NodeDefinition[]): JsonSchema {
  return {
    $schema: 'http://json-schema.org/draft-07/schema#',
    title: 'AwaitStep node',
    ...nodeSchema(definitions),
  }
}

/**
 * The schema of a `workflow.json`: each node is the path of its own file, or
 * the node itself. A node of a kind it was not given (one not installed here)
 * is not checked.
 */
export function workflowFileSchema(definitions: readonly NodeDefinition[]): JsonSchema {
  const text = TEXT
  return {
    $schema: 'http://json-schema.org/draft-07/schema#',
    title: 'AwaitStep workflow',
    type: 'object',
    required: ['name', 'entry', 'nodes', 'edges'],
    properties: {
      $schema: text,
      name: text,
      description: text,
      entry: { ...text, description: 'The id of the node the workflow starts at' },
      nodes: {
        type: 'array',
        description: 'The workflow’s nodes, in order: each is the path of the node’s own file',
        items: {
          anyOf: [
            { ...text, description: 'The node’s own file, such as nodes/send_email.json' },
            nodeSchema(definitions),
          ],
        },
      },
      edges: {
        type: 'array',
        items: {
          type: 'object',
          required: ['from', 'to'],
          properties: { from: text, to: text },
        },
      },
    },
  }
}
