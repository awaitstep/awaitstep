import type { Person } from '../../../types/dashboard/session'

// The Add people picker's people (21a, 21b): what it says about each, and finding them.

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
