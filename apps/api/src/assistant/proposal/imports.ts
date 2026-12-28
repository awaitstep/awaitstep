import { PROJECT_IMPORT_PREFIX, STEP_SOURCE_DIR } from '@awaitstep/ir'
import { importSpecifiers, resolves } from '../../lib/import-check.js'
import { nodesOf, type Delta, type Doc, type Json } from './delta.js'
import type { Unit } from './units.js'

/** The first can't be kept without the second, nor the second discarded without the first. */
export type Need = readonly [id: string, needs: string]

/**
 * Which changes need another for its file: code that imports a new file needs
 * that file, and a file can only go with whatever stops importing it.
 * `sources` is what is saved of the files that change.
 */
export function importNeeds(
  units: readonly Unit[],
  delta: Delta,
  saved: Doc,
  sources: ReadonlyMap<string, string>,
): Need[] {
  const files = units.filter(({ kind }) => kind === 'file')
  const added = files.filter(({ change }) => change === 'new')
  const removed = files.filter(({ change }) => change === 'removed')
  if (added.length + removed.length === 0) return []

  const nodes = nodesOf(saved)
  return units.flatMap((unit): Need[] => {
    if (unit.kind !== 'node' && unit.kind !== 'file') return []
    const file = unit.kind === 'file'
    const changed = file ? delta.files[unit.ref] : delta.nodes[unit.ref]
    if (!changed) return []
    const [was, now] = file
      ? [[sources.get(unit.ref) ?? ''], [delta.files[unit.ref]!.file?.source ?? '']]
      : [codeOf(nodes.get(unit.ref)), codeOf(delta.nodes[unit.ref]!.node)]
    const path = file ? unit.ref : `${STEP_SOURCE_DIR}/step.ts`
    const imports = importing(path, now)
    const imported = removed.length > 0 ? importing(path, was) : () => false
    return [
      ...added.filter(({ ref }) => imports(ref)).map(({ id }): Need => [unit.id, id]),
      ...removed
        .filter(({ ref }) => imported(ref) && !imports(ref))
        .map(({ id }): Need => [id, unit.id]),
    ].filter(([id, needs]) => id !== needs)
  })
}

/** What a node holds that may be code. */
function codeOf(node: Json | null | undefined): string[] {
  return Object.values((node?.['data'] as Json | undefined) ?? {}).filter(
    (value) => typeof value === 'string',
  )
}

/** Whether this code, at `path`, imports a project file. */
function importing(path: string, code: readonly string[]): (file: string) => boolean {
  const targets = code.flatMap(importSpecifiers).flatMap((specifier) => {
    if (specifier.startsWith(PROJECT_IMPORT_PREFIX)) {
      return [specifier.slice(PROJECT_IMPORT_PREFIX.length)]
    }
    return specifier.startsWith('.') ? [joined(path, specifier)] : []
  })
  return (file) => targets.some((target) => resolves(target, new Set([file])))
}

function joined(from: string, specifier: string): string {
  const parts = from.split('/').slice(0, -1)
  for (const part of specifier.split('/')) {
    if (part === '..') parts.pop()
    else if (part !== '.' && part !== '') parts.push(part)
  }
  return parts.join('/')
}
