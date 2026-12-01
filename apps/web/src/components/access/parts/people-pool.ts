import type { ProjectCandidate, WorkspaceCandidate } from '@awaitstep/ir'
import { toPerson } from '../../../data/dashboard/api/records'
import type { Person } from '../../../types/dashboard/session'

// What the Add people picker (21a, 21b) says about each person it offers.

/** `has`: already where they'd be added (shown, not pickable); `project`: in the project; `org`: only in the org. */
export type PoolTier = 'has' | 'project' | 'org'

export interface PoolPerson {
  person: Person
  tier: PoolTier
  /** "In Project 101 · IT", "Already has access · whole project"; the email when there's nothing to say. */
  note: string
  /** In the org but not the project: adding them to a workspace brings them into it (21b). */
  joins: boolean
}

const WORKSPACE_ROLE_LABEL = { admin: 'Workspace admin', editor: 'Editor', viewer: 'Viewer' }

function wideLabel(wide: NonNullable<ProjectCandidate['wide']>): string {
  if (wide.orgRole === 'owner') return 'Org owner'
  if (wide.orgRole === 'admin') return 'Org admin'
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

/** People whose name or email has `query` in it; everyone for an empty one. */
export function matchPool(pool: PoolPerson[], query: string): PoolPerson[] {
  const q = query.trim().toLowerCase()
  if (!q) return pool
  return pool.filter(
    ({ person }) => person.name.toLowerCase().includes(q) || person.email.toLowerCase().includes(q),
  )
}

const EMAIL = /^[^@\s]+@[^@\s]+\.[^@\s]+$/

/** The address to offer "Invite {email}" for: a full email nobody in the org has, not picked yet. */
export function inviteCandidate(
  query: string,
  pool: PoolPerson[],
  pickedEmails: string[],
): string | null {
  const email = query.trim().toLowerCase()
  if (!EMAIL.test(email)) return null
  if (pool.some(({ person }) => person.email.toLowerCase() === email)) return null
  if (pickedEmails.includes(email)) return null
  return email
}
