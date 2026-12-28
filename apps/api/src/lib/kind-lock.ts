import type { ValidationError } from '@awaitstep/ir'
import type { Workflow } from '@awaitstep/db'

/** A workflow or function's kind is set when it is created (or imported) and never changes. */
export const KIND_LOCKED =
  'A workflow can’t become a function, or a function a workflow. Create a new one.'

type ItemKind = NonNullable<Workflow['kind']>

/**
 * A document with no `kind` takes the item's: versions saved before the field
 * existed, and saves that leave it out, are the item's own kind.
 */
export function withItemKind<T>(ir: T, itemKind: ItemKind | undefined): T {
  if (itemKind !== 'script' || typeof ir !== 'object' || ir === null || Array.isArray(ir)) {
    return ir
  }
  return 'kind' in ir && ir.kind !== undefined ? ir : { ...ir, kind: 'script' }
}

/** A document that declares another kind than its item's: one error, else none. */
export function kindMismatch(ir: { kind?: string }, itemKind: ItemKind): ValidationError[] {
  const declared = ir.kind ?? itemKind
  const stored = itemKind === 'script' ? 'script' : 'workflow'
  if ((declared === 'script' ? 'script' : 'workflow') === stored) return []
  const noun = stored === 'script' ? 'a function' : 'a workflow'
  return [{ path: 'kind', message: `This is ${noun}. ${KIND_LOCKED}` }]
}
