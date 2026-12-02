import { describe, expect, it } from 'vitest'
import type { SwitcherOrg, SwitcherProject, SwitcherWorkspace } from '@awaitstep/ir'
import { orgDetail, projectDetail, workspaceDetail } from '../switcher-details'

const NOW = new Date('2026-10-27T12:00:00Z')

const chip = (slug: string, name: string) => ({ slug, name })

function project(workspaces: ReturnType<typeof chip>[]): SwitcherProject {
  return { slug: 'p', name: 'P', workspaces }
}

function workspace(
  counts: { workflows: number; functions: number },
  members: number,
  createdAt: string,
): SwitcherWorkspace {
  return { slug: 'w', name: 'W', colour: 'green', ...counts, members, createdAt }
}

describe('switcher details', () => {
  it('describes an org by your role and its size', () => {
    const org: SwitcherOrg = {
      slug: 'acme',
      name: 'Acme',
      role: 'owner',
      projectCount: 3,
      memberCount: 6,
    }
    expect(orgDetail(org)).toBe('Owner, 3 projects, 6 members')
    expect(orgDetail({ ...org, role: 'member', projectCount: 1, memberCount: 1 })).toBe(
      'Member, 1 project, 1 member',
    )
  })

  it('names a project’s workspaces and where it opens, when there’s a choice', () => {
    const p101 = project([chip('sales', 'Sales'), chip('it', 'IT'), chip('support', 'Support')])
    expect(projectDetail(p101, [])).toBe('3 workspaces (Sales, IT, Support), opens in Sales')
    expect(projectDetail(p101, ['gone', 'it'])).toBe(
      '3 workspaces (Sales, IT, Support), opens in IT',
    )
    expect(projectDetail(project([chip('default', 'Default')]), [])).toBe('1 workspace')
  })

  it('counts a workspace’s workflows and members, or says it’s new and empty', () => {
    expect(workspaceDetail(workspace({ workflows: 4, functions: 2 }, 4, '2026-01-01'), NOW)).toBe(
      '4 workflows · 4 members',
    )
    expect(
      workspaceDetail(workspace({ workflows: 0, functions: 0 }, 2, '2026-10-27T08:00:00Z'), NOW),
    ).toBe('New · nothing built yet')
    expect(workspaceDetail(workspace({ workflows: 0, functions: 0 }, 2, '2026-01-01'), NOW)).toBe(
      'Nothing built yet',
    )
  })
})
