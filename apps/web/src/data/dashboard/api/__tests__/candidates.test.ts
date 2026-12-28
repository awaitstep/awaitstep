import { describe, expect, it } from 'vitest'
import type { ProjectCandidate, WorkspaceCandidate } from '@awaitstep/ir'
import { inviteCandidate, matchPool } from '../../../../components/access/parts/people-pool'
import type { Person } from '../../../../types/dashboard/session'
import { projectPool, workspacePool } from '../candidates'

function person(id: string, name: string): Person {
  return { id, name, email: `${id}@acme.test`, initials: name.slice(0, 2), image: null }
}

const lena = person('lena', 'Lena Ortiz')
const priya = person('priya', 'Priya Shah')
const sam = person('sam', 'Sam Hall')
const tom = person('tom', 'Tom Becker')
const daniel = person('daniel', 'Daniel Kim')

const row = (p: Person) => ({ id: p.id, name: p.name, email: p.email, image: null })

const forSales: WorkspaceCandidate[] = [
  { ...row(lena), here: null, inProject: true, workspaces: ['IT'] },
  { ...row(priya), here: null, inProject: true, workspaces: [] },
  { ...row(sam), here: null, inProject: false, workspaces: [] },
  { ...row(tom), here: { role: 'admin', inherited: true }, inProject: true, workspaces: [] },
  {
    ...row(daniel),
    here: { role: 'editor', inherited: false },
    inProject: true,
    workspaces: ['Sales'],
  },
]

const forProject: ProjectCandidate[] = [
  { ...row(lena), wide: null, workspaces: ['IT'] },
  { ...row(priya), wide: { orgRole: 'member', projectRole: 'member' }, workspaces: [] },
  { ...row(sam), wide: null, workspaces: [] },
  { ...row(tom), wide: { orgRole: 'member', projectRole: 'admin' }, workspaces: [] },
  { ...row(daniel), wide: null, workspaces: ['Sales'] },
]

describe('workspacePool (21b)', () => {
  it('marks who has access, who is in the project, and who joins it too', () => {
    const pool = workspacePool(forSales, { orgName: 'Acme Inc', projectName: 'Project 101' })
    expect(pool.map((p) => [p.person.name, p.tier, p.note, p.joins])).toEqual([
      ['Lena Ortiz', 'project', 'In Project 101 · IT', false],
      ['Priya Shah', 'project', 'In Project 101', false],
      ['Sam Hall', 'org', 'In Acme Inc, not in Project 101', true],
      ['Tom Becker', 'has', 'Already has access · whole project', false],
      ['Daniel Kim', 'has', 'Already has access · Editor', false],
    ])
  })
})

describe('projectPool (21a)', () => {
  it('names an org owner or admin before any role they hold in the project', () => {
    const pool = projectPool([
      { ...row(sam), wide: { orgRole: 'owner', projectRole: null }, workspaces: [] },
      { ...row(tom), wide: { orgRole: 'admin', projectRole: 'member' }, workspaces: ['IT'] },
    ])
    expect(pool.map((p) => p.note)).toEqual([
      'Already in this project · Organization owner',
      'Already in this project · Organization admin',
    ])
  })

  it('marks who is already in the project and how, and shows the rest by email', () => {
    const pool = projectPool(forProject)
    expect(pool.map((p) => [p.person.name, p.tier, p.note])).toEqual([
      ['Lena Ortiz', 'has', 'Already in this project · IT'],
      ['Priya Shah', 'has', 'Already in this project · Member'],
      ['Sam Hall', 'org', 'sam@acme.test'],
      ['Tom Becker', 'has', 'Already in this project · Project admin'],
      ['Daniel Kim', 'has', 'Already in this project · Sales'],
    ])
  })
})

describe('matchPool and inviteCandidate', () => {
  const pool = projectPool(forProject)

  it('filters by name or email', () => {
    expect(matchPool(pool, 'SAM').map((p) => p.person.id)).toEqual(['sam'])
    expect(matchPool(pool, 'tom@').map((p) => p.person.id)).toEqual(['tom'])
    expect(matchPool(pool, ' ')).toHaveLength(5)
  })

  it('offers an invite only for a full, new, unpicked address', () => {
    expect(inviteCandidate('jo@new.test', pool, [])).toBe('jo@new.test')
    expect(inviteCandidate('Jo@New.test ', pool, [])).toBe('jo@new.test')
    expect(inviteCandidate('jo@new', pool, [])).toBeNull()
    expect(inviteCandidate('sam@acme.test', pool, [])).toBeNull()
    expect(inviteCandidate('jo@new.test', pool, ['jo@new.test'])).toBeNull()
  })
})
