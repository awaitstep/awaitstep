import { migrateArtifact, validateArtifact, type ArtifactIR } from '@awaitstep/ir'

/** An exported workflow or function file, checked and ready to become an item. */
export interface ImportedFile {
  ir: ArtifactIR
  kind: 'workflow' | 'script'
  name: string
  description?: string
}

// The API refuses request bodies over 1 MB (`apps/api/src/lib/request-limits.ts`),
// so a larger export could never be saved; refuse it before reading it into the tab.
export const MAX_IMPORT_BYTES = 1024 * 1024

export const TOO_LARGE = 'That file is over 1 MB, too large to import.'

export const NOT_JSON = 'That file isn’t valid JSON. Pick a .json file exported from AwaitStep.'

// A broken export can fail on every node; the first few say what's wrong.
const SHOWN_ERRORS = 3

function nameFromFile(fileName: string): string {
  return fileName.replace(/(\.ir)?\.json$/i, '').trim()
}

const KIND_NOUN = { workflow: 'workflow', script: 'function' } as const

/** The refusal of a file of the other kind: a kind is chosen on import and never changes. */
export function wrongKindMessage(
  found: ImportedFile['kind'],
  expected: ImportedFile['kind'],
): string {
  return `That file is a ${KIND_NOUN[found]}, not a ${KIND_NOUN[expected]}.`
}

/**
 * Reads an export (`ArtifactIR` JSON) the way the API will store it, so a bad
 * file, or one of another kind than `expected`, is refused before anything is
 * created. Throws an `Error` whose message says why. The name is the export's,
 * else the file's.
 */
export function parseImportFile(
  content: string,
  fileName: string,
  expected: ImportedFile['kind'],
): ImportedFile {
  let parsed: unknown
  try {
    parsed = JSON.parse(content)
  } catch {
    throw new Error(NOT_JSON)
  }
  // As the API does on save: an older export is brought up to date first.
  const result = validateArtifact(migrateArtifact(parsed))
  if (!result.ok) {
    const shown = result.errors
      .slice(0, SHOWN_ERRORS)
      .map((e) => (e.path ? `${e.path}: ${e.message}` : e.message))
    const more = result.errors.length - shown.length
    throw new Error(
      `That file isn’t a workflow or function export: ${shown.join('; ')}${more > 0 ? ` (and ${more} more)` : ''}.`,
    )
  }
  const ir = result.value
  const description = ir.metadata.description?.trim()
  const kind = ir.kind === 'script' ? 'script' : 'workflow'
  if (kind !== expected) throw new Error(wrongKindMessage(kind, expected))
  return {
    ir,
    kind,
    name:
      ir.metadata.name.trim() ||
      nameFromFile(fileName) ||
      (kind === 'script' ? 'Imported function' : 'Imported workflow'),
    ...(description && { description }),
  }
}

/**
 * The file Export downloads: the stored document, with the item's kind written
 * in when it has none (versions saved before the field existed), so a
 * function's export imports as a function.
 */
export function exportedDocument(irJson: string, kind: ImportedFile['kind']): string {
  if (kind !== 'script') return irJson
  let doc: unknown
  try {
    doc = JSON.parse(irJson)
  } catch {
    return irJson
  }
  if (typeof doc !== 'object' || doc === null || Array.isArray(doc) || 'kind' in doc) return irJson
  return JSON.stringify({ ...doc, kind: 'script' })
}
