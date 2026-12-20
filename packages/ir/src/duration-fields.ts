import { bundledNodeDefinitions } from './bundled-nodes/index.js'
import { visibleFields, type ConfigSchemaSource, type NodeTabKind } from './field-visibility.js'
import type { ConfigField, NodeDefinition } from './node-definition.js'
import { pauseDurationProblem, readDuration } from './pause-duration.js'
import { isBuiltinNodeType, type WorkflowNode } from './types.js'

/** A duration field a node's data shows, with what it holds. */
export interface DurationField {
  id: string
  field: ConfigField
  value: unknown
}

/** Unset, null or blank text. */
function isBlank(value: unknown): boolean {
  return value === undefined || value === null || (typeof value === 'string' && !value.trim())
}

/**
 * The fields marked as durations (`validation: { format: 'duration' }`) that show for this data, in
 * schema order: with `set`, only those holding a value. Every duration, a built-in node's or a custom
 * node's, is checked from here, so a new duration field is covered by being marked as one.
 */
export function durationFields(
  source: ConfigSchemaSource,
  data: Record<string, unknown>,
  { set = true, kind }: { set?: boolean; kind?: NodeTabKind } = {},
): DurationField[] {
  if (!source) return []
  const fields: DurationField[] = []
  for (const [id, field] of Object.entries(visibleFields(source, data, { kind }))) {
    if (field.validation?.format !== 'duration') continue
    const value = Object.hasOwn(data, id) ? data[id] : undefined
    if (set && isBlank(value)) continue
    fields.push({ id, field, value })
  }
  return fields
}

/** A duration field whose value is refused, and why (the message completes "<label> …"). */
export interface DurationFieldProblem {
  id: string
  label: string
  problem: string
}

/**
 * The durations a node shows that are not written the way the canvas writes them. A built-in node's
 * (a Sleep, a wait's timeout, how long a call waits for its run) are pauses, held to a year too; unset,
 * one with a default takes it when the code is written, and blank, only one that isn't required is left
 * out of the code. A custom node's (`definition`, which only the caller knows) are checked when set.
 * In a function (`kind`), a workflow-only tab's fields are not shown, so not checked.
 */
export function durationFieldProblems(
  node: Pick<WorkflowNode, 'type' | 'data'>,
  definition?: Pick<NodeDefinition, 'configSchema'>,
  kind?: NodeTabKind,
): DurationFieldProblem[] {
  const problems: DurationFieldProblem[] = []
  if (isBuiltinNodeType(node.type)) {
    const builtin = bundledNodeDefinitions.find((known) => known.id === node.type)
    for (const { id, field, value } of durationFields(builtin, node.data, { set: false, kind })) {
      if (value === undefined || value === null) {
        if (!field.required || field.default !== undefined) continue
      } else if (isBlank(value) && !field.required) continue
      const problem = pauseDurationProblem(value)
      if (problem) problems.push({ id, label: field.label, problem })
    }
    return problems
  }
  for (const { id, field, value } of durationFields(definition, node.data, { kind })) {
    const ms = readDuration(value)
    if (typeof ms === 'string') problems.push({ id, label: field.label, problem: ms })
  }
  return problems
}
