import {
  migrateArtifact,
  validateArtifact,
  withNameStyle,
  type ArtifactIR,
  type Result,
  type ValidationError,
} from '@awaitstep/ir'
import { generatedCodeProblems } from './generated-code-problems.js'
import { generationLimitProblems } from './generation-limits.js'
import { normalizeStepModules, stepModuleProblems } from './step-module.js'

/**
 * What a save refuses, in the order it refuses it, in two halves so a caller
 * can read what the second half needs (the version before) only once the
 * first has passed. Whoever judges a document before it is stored (the save
 * route, a check of local files) asks these two, so they refuse the same
 * documents with the same words.
 */

/**
 * Is it a document a save takes at all: its shape and graph, anything the
 * caller adds (`also`, judged on the valid document), then the generator's
 * limits, which are checked before anything walks the graph.
 */
export function checkSavedDocument(
  input: unknown,
  also?: (document: ArtifactIR) => ValidationError[],
): Result<ArtifactIR, ValidationError[]> {
  const validation = validateArtifact(migrateArtifact(input))
  if (!validation.ok) return validation
  const more = also?.(validation.value) ?? []
  if (more.length > 0) return { ok: false, errors: more }
  const limits = generationLimitProblems(validation.value)
  if (limits.length > 0) return { ok: false, errors: limits }
  return validation
}

/**
 * The document as a save stores it (how its code writes names settled against
 * the version `before` it, each step's code as a module), or what is wrong
 * with its code: a module that does not export its step's function, and what
 * its generated code could not run as drawn.
 */
export function checkSavedCode(
  document: ArtifactIR,
  before: { nameStyle?: unknown } | null,
): Result<ArtifactIR, ValidationError[]> {
  const saved = normalizeStepModules(withNameStyle(document, before))
  const modules = stepModuleProblems(saved)
  if (modules.length > 0) return { ok: false, errors: modules }
  const code = generatedCodeProblems(saved)
  if (code.length > 0) return { ok: false, errors: code }
  return { ok: true, value: saved }
}
