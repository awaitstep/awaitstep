import type { ReactNode } from 'react'
import { PlaceContext } from '../../data/dashboard/place'
import { useScope } from '../../data/dashboard/workspaces'
import type { ScopeSlugs } from '../../types/dashboard/scope'

/**
 * The dashboard shell's part for a test: resolves `slugs` once and hands the
 * place to what it wraps, as the shell does for the page a URL names.
 */
export function PlaceAt({ slugs, children }: { slugs: ScopeSlugs; children: ReactNode }) {
  const scope = useScope(slugs).data
  return (
    <PlaceContext.Provider value={scope?.found ? scope : null}>{children}</PlaceContext.Provider>
  )
}
