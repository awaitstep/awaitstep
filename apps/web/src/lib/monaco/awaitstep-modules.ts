/**
 * Ambient declarations for the generated `#awaitstep/*` modules, shared by
 * every editor.
 *
 * The code workspace resolves these through the bundle's own emitted models
 * (`paths` in `project-config.ts`). The canvas's step-code editors have no
 * bundle models, so without these a step importing a generated module
 * would have no completion and no hover. The declarations are built from the
 * same sources the provider emits, so they cannot drift from the runtime.
 */

export { AWAITSTEP_MODULES_DTS } from '@awaitstep/codegen'
export { CLOUDFLARE_MODULES_DTS } from '@awaitstep/provider-cloudflare/editor-types'
