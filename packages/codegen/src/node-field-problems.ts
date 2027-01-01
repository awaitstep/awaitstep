import {
  configFields,
  durationFieldProblems,
  invalidOptionFields,
  isBuiltinNodeType,
  missingRequiredFields,
  type ArtifactIR,
  type NodeDefinition,
} from '@awaitstep/ir'
import type { SourceDiagnostic } from './types.js'

/**
 * "<Node>: <Field> is required" for each custom or marketplace node field left
 * empty, and "isn't one of its options" for a select holding a value it does
 * not offer (which would hide the fields that depend on it). Warnings: a
 * workflow may be saved half filled in.
 */
export function requiredFieldProblems(
  ir: ArtifactIR,
  definitionOf: (type: string) => NodeDefinition | undefined,
): SourceDiagnostic[] {
  const problems: SourceDiagnostic[] = []
  for (const node of ir.nodes) {
    if (isBuiltinNodeType(node.type)) continue
    const definition = definitionOf(node.type)
    const fields = configFields(definition)
    for (const fieldId of missingRequiredFields(definition, node.data)) {
      problems.push({
        source: 'ir',
        nodeId: node.id,
        message: `${node.name}: ${fields[fieldId]?.label ?? fieldId} is required`,
        severity: 'warning',
      })
    }
    for (const fieldId of invalidOptionFields(definition, node.data)) {
      problems.push({
        source: 'ir',
        nodeId: node.id,
        message: `${node.name}: ${fields[fieldId]?.label ?? fieldId} isn’t one of its options`,
        severity: 'warning',
      })
    }
  }
  return problems
}

/**
 * "<Node>: <Field> can't be read …" for each custom or marketplace node
 * duration not written as the canvas writes it. Built-in nodes' durations are
 * refused when the version is saved.
 */
export function durationProblems(
  ir: ArtifactIR,
  definitionOf: (type: string) => NodeDefinition | undefined,
): SourceDiagnostic[] {
  const problems: SourceDiagnostic[] = []
  for (const node of ir.nodes) {
    if (isBuiltinNodeType(node.type)) continue
    for (const { label, problem } of durationFieldProblems(
      node,
      definitionOf(node.type),
      ir.kind === 'script' ? 'function' : 'workflow',
    )) {
      problems.push({ source: 'ir', nodeId: node.id, message: `${node.name}: ${label} ${problem}` })
    }
  }
  return problems
}
