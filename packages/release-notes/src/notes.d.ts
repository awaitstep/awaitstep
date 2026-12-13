import type { ReleaseNote } from '@awaitstep/ir'

// Replaced with the parsed fragments by `tsup.config.ts`.
declare global {
  const __CORE_NOTES__: readonly ReleaseNote[]
  const __SELF_HOST_NOTES__: readonly ReleaseNote[]
  const __NOTES_SINCE__: string | null
}
