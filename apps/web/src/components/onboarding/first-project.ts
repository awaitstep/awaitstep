import type { ProjectSlugs } from '../../lib/dashboard-paths'
import { tabStorage } from '../../stores/ssr-safe-storage'

const KEY = 'awaitstep-first-project'

/** The project someone just started, which Steppy asks them to name. */
export interface FirstProject extends ProjectSlugs {
  id: string
}

/** Keeps it through the page loads between the names and Steppy. */
export function keepFirstProject(first: FirstProject): void {
  tabStorage().setItem(KEY, JSON.stringify(first))
}

function read(): FirstProject | null {
  const kept = tabStorage().getItem(KEY)
  tabStorage().removeItem(KEY)
  try {
    return kept ? (JSON.parse(kept) as FirstProject) : null
  } catch {
    return null
  }
}

let taken: FirstProject | null | undefined

/** The one kept, if it is this one. Once: after a reload there is none, and the project opens. */
export function takeFirstProject({ org, project }: ProjectSlugs): FirstProject | null {
  taken ??= read()
  return taken?.org === org && taken.project === project ? taken : null
}
