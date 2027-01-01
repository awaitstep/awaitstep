import { CLOUDFLARE_PRIMITIVES_SOURCE } from '../runtime/cloudflare-source.js'
import { CF_RUNTIME_DTS } from './runtime-dts.js'

/**
 * What an editor needs to type code written for the Cloudflare runtime: the
 * ambient Worker and Workflow types, the `#awaitstep/cloudflare` module and
 * the interface each resource kind is bound as. Strings only, with no
 * dependency on the deploy tooling, so anything that edits code can load it.
 */

export { CF_RUNTIME_DTS }

/** Cloudflare-only primitive declarations, loaded with the Cloudflare type pack. */
export const CLOUDFLARE_MODULES_DTS = `declare module '#awaitstep/cloudflare' {
${CLOUDFLARE_PRIMITIVES_SOURCE}
}
`

/** Everything ambient a Cloudflare project's code may name. */
export const CLOUDFLARE_TYPE_PACK = `${CF_RUNTIME_DTS}
${CLOUDFLARE_MODULES_DTS}
declare module 'cloudflare:*';
`

/** The interface a resource of each kind is bound as; a kind not listed stays `any`. */
export const CLOUDFLARE_BINDING_TYPES: Readonly<Record<string, string>> = {
  kv: 'KVNamespace',
  d1: 'D1Database',
  r2: 'R2Bucket',
  queue: 'Queue',
  service: 'ServiceBinding',
  workflow: 'Workflow',
}

/** Lines every Cloudflare workflow's `Env` starts with: the binding generated for the workflow itself. */
export const CLOUDFLARE_ENV_FIRST_LINES: readonly string[] = [
  '  /** The Cloudflare workflow binding generated for this canvas. */',
  '  WORKFLOW: Workflow;',
]
