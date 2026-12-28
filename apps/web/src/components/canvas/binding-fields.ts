import type { ClientBindingType } from '@awaitstep/provider-cloudflare/codegen'

/**
 * The resource field the Add binding form shows for a kind:
 * - `declaration` — a name that is the same on every account (bucket, queue,
 *   index, service), saved with the binding;
 * - `mapping` — an id that only means something on one account (KV, D1,
 *   Hyperdrive), saved as that connection's mapping; without a connection
 *   there is nowhere to save it yet;
 * - `none` — the binding needs no resource (Workers AI, Browser, …).
 */
export type BindingResourceField =
  | { target: 'declaration'; label: string }
  | { target: 'mapping'; label: string }
  | { target: 'mapping-later' }
  | { target: 'none' }

const NAME_LABELS: Partial<Record<ClientBindingType, string>> = {
  r2: 'Bucket name',
  queue: 'Queue name',
  vectorize: 'Index name',
  service: 'Service name',
}

const ID_LABELS: Partial<Record<ClientBindingType, string>> = {
  kv: 'Namespace ID',
  d1: 'Database ID',
  hyperdrive: 'Hyperdrive config ID',
}

export function bindingResourceField(
  kind: ClientBindingType,
  hasConnection: boolean,
): BindingResourceField {
  const name = NAME_LABELS[kind]
  if (name) return { target: 'declaration', label: name }
  const id = ID_LABELS[kind]
  if (!id) return { target: 'none' }
  return hasConnection ? { target: 'mapping', label: id } : { target: 'mapping-later' }
}

/** Where a row in the bindings list comes from, which decides how it is removed. */
export type BindingSource = 'workflow' | 'profile' | 'code' | 'files'

export type BindingRowAction = 'remove' | 'edit-profile' | 'none'

/**
 * Only a binding added to the workflow can be removed here. A profile binding
 * is edited in its file; one found in step code goes when the code stops using
 * it, so removing the row would only bring it back.
 */
export function bindingRowAction(source: BindingSource): BindingRowAction {
  if (source === 'workflow') return 'remove'
  if (source === 'profile') return 'edit-profile'
  return 'none'
}

/** Where a binding comes from, for the ones not added in this list (those need no label). */
export const BINDING_SOURCE_LABELS: Record<BindingSource, string | null> = {
  workflow: null,
  profile: 'From providers/cloudflare.ts',
  code: 'Found in step code',
  files: 'Used in project files or the Library',
}

/**
 * Bindings grouped by type for the list: types in the order given (the
 * picker's order), names sorted within a type.
 */
export function groupBindingsByType<T extends { name: string; type: string }>(
  bindings: readonly T[],
  typeOrder: readonly string[],
): { type: T['type']; items: T[] }[] {
  const groups = new Map<T['type'], T[]>()
  for (const binding of bindings) {
    const items = groups.get(binding.type) ?? []
    items.push(binding)
    groups.set(binding.type, items)
  }
  const rank = (type: string) => {
    const index = typeOrder.indexOf(type)
    return index === -1 ? typeOrder.length : index
  }
  return [...groups.entries()]
    .sort(([a], [b]) => rank(a) - rank(b) || a.localeCompare(b))
    .map(([type, items]) => ({
      type,
      items: [...items].sort((a, b) => a.name.localeCompare(b.name)),
    }))
}

const EXAMPLE_NAMES: Record<ClientBindingType, string> = {
  kv: 'KV_USERS',
  d1: 'DB',
  r2: 'UPLOADS',
  queue: 'JOBS',
  ai: 'AI',
  vectorize: 'EMBEDDINGS',
  analytics_engine: 'EVENTS',
  hyperdrive: 'POSTGRES',
  browser: 'BROWSER',
  service: 'AUTH_SERVICE',
  workflow: 'NEXT_WORKFLOW',
}

/** The step-code helper for a type: the type's own name, except Analytics Engine. */
const ACCESSORS: Partial<Record<ClientBindingType, string>> = {
  analytics_engine: 'analyticsEngine',
}

/** A typical binding name for a type, and the call that uses it in step code. */
export function bindingNameExample(kind: ClientBindingType): { name: string; call: string } {
  const name = EXAMPLE_NAMES[kind]
  return { name, call: `${ACCESSORS[kind] ?? kind}(env, '${name}')` }
}

/** Kinds whose resource is a name (bucket, queue, …) rather than an account-specific ID. */
export function takesResourceName(kind: ClientBindingType): boolean {
  return NAME_LABELS[kind] !== undefined
}

/** Kinds whose resource can be set per connection: a name or an ID. */
export function takesResource(kind: ClientBindingType): boolean {
  return takesResourceName(kind) || ID_LABELS[kind] !== undefined
}

export interface SavedResource {
  kind?: string
  resourceId?: string
  resourceName?: string
}

/**
 * The resource a connection holds for a binding, or null. One saved for a
 * different type (a removed binding whose name came back as another type)
 * does not count: deploying it would fail.
 */
export function savedResourceFor(
  kind: ClientBindingType,
  saved: SavedResource | undefined,
): string | null {
  if (!saved) return null
  if (saved.kind && saved.kind !== kind) return null
  return saved.resourceId ?? saved.resourceName ?? null
}

/** The value a connection saves for a binding's resource. */
export function resourceMapping(kind: ClientBindingType, value: string): SavedResource {
  return takesResourceName(kind) ? { kind, resourceName: value } : { kind, resourceId: value }
}
