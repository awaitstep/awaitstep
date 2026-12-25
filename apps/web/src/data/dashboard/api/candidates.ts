import type { ProjectCandidate, WorkspaceCandidate } from '@awaitstep/ir'
import type { PoolPerson } from '../../../components/access/parts/people-pool'
import { toPerson } from './records'

// Add people's candidate rows → the picker's pool (21a, 21b).

const WORKSPACE_ROLE_LABEL = { admin: 'Workspace admin', editor: 'Editor', viewer: 'Viewer' }

function wideLabel(wide: NonNullable<ProjectCandidate['wide']>): string {
  if (wide.orgRole === 'owner') return 'Organization owner'
  if (wide.orgRole === 'admin') return 'Organization admin'
  return wide.projectRole === 'admin' ? 'Project admin' : 'Member'
}

/** 21b's people: who already opens the workspace, who's in the project, who's only in the org. */
export function workspacePool(
  candidates: WorkspaceCandidate[],
  { orgName, projectName }: { orgName: string; projectName: string },
): PoolPerson[] {
  return candidates.map((row): PoolPerson => {
    const person = toPerson(row)
    if (row.here) {
      const how = row.here.inherited ? 'whole project' : WORKSPACE_ROLE_LABEL[row.here.role]
      return { person, tier: 'has', note: `Already has access · ${how}`, joins: false }
    }
    if (row.inProject) {
      const where = row.workspaces.length > 0 ? ` · ${row.workspaces.join(', ')}` : ''
      return { person, tier: 'project', note: `In ${projectName}${where}`, joins: false }
    }
    return { person, tier: 'org', note: `In ${orgName}, not in ${projectName}`, joins: true }
  })
}

/** 21a's people: who's already in the project (and how), and everyone else in the org. */
export function projectPool(candidates: ProjectCandidate[]): PoolPerson[] {
  return candidates.map((row): PoolPerson => {
    const person = toPerson(row)
    if (row.wide || row.workspaces.length > 0) {
      const how = row.wide ? wideLabel(row.wide) : row.workspaces.join(', ')
      return { person, tier: 'has', note: `Already in this project · ${how}`, joins: false }
    }
    return { person, tier: 'org', note: person.email, joins: false }
  })
}
