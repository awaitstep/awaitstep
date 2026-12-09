import { describe, expect, it } from 'vitest'
import type { KeyLevel } from '../../../../types/dashboard/api-keys'
import {
  KEY_CATALOG,
  KEY_PRESETS,
  countGrants,
  matchPreset,
  presetPermissions,
  toggleGrant,
} from '../key-permissions'

const LEVELS: KeyLevel[] = ['organization', 'project', 'workspace']

describe('key permission catalog', () => {
  it('never offers workflow actions to organization keys', () => {
    const resources = KEY_CATALOG.organization.map((resource) => resource.id)
    expect(resources).not.toContain('workflows')
    expect(KEY_CATALOG.organization.flatMap((resource) => resource.actions)).not.toContain('deploy')
    expect(KEY_PRESETS.organization).not.toContain('deploy-run')
  })

  it('offers the audit log read-only to organization keys only (B7)', () => {
    expect(KEY_CATALOG.organization.find((r) => r.id === 'audit')?.actions).toEqual(['read'])
    expect(KEY_CATALOG.project.some((r) => r.id === 'audit')).toBe(false)
    expect(KEY_CATALOG.workspace.some((r) => r.id === 'audit')).toBe(false)
  })
})

describe('presets', () => {
  it.each([
    [
      'Read only grants read on every resource and nothing else',
      'workspace',
      'read',
      { workflows: ['read'], runs: ['read'], variables: ['read'], library: ['read'] },
    ],
    [
      'Deploy & run adds deploy and run on workflows to Read only',
      'project',
      'deploy-run',
      {
        workspaces: ['read'],
        workflows: ['read', 'deploy', 'run'],
        runs: ['read'],
        variables: ['read'],
        library: ['read'],
        members: ['read'],
      },
    ],
    [
      'Full access grants every valid cell',
      'organization',
      'full',
      {
        projects: ['read', 'write', 'delete'],
        members: ['read'],
        connections: ['read', 'write', 'delete'],
        resources: ['read', 'write', 'delete'],
        audit: ['read'],
      },
    ],
  ] as const)('%s', (_name, level, preset, expected) => {
    expect(presetPermissions(level, preset)).toEqual(expected)
  })

  it.each(LEVELS)('matches each %s preset to its own permissions', (level) => {
    for (const preset of KEY_PRESETS[level]) {
      expect(matchPreset(level, presetPermissions(level, preset))).toBe(preset)
    }
  })

  it('matches regardless of action order or empty resources', () => {
    expect(
      matchPreset('workspace', {
        workflows: ['run', 'deploy', 'read'],
        variables: ['read'],
        library: ['read'],
        runs: ['read'],
      }),
    ).toBe('deploy-run')
  })

  it('is custom when the ticks match no preset, including none at all', () => {
    expect(matchPreset('workspace', { workflows: ['read'] })).toBe('custom')
    expect(matchPreset('workspace', {})).toBe('custom')
  })
})

describe('toggleGrant', () => {
  it('adds a cell in catalog order and removes it again', () => {
    const added = toggleGrant('workspace', { workflows: ['read', 'run'] }, 'workflows', 'deploy')
    expect(added).toEqual({ workflows: ['read', 'deploy', 'run'] })
    expect(toggleGrant('workspace', added, 'workflows', 'deploy')).toEqual({
      workflows: ['read', 'run'],
    })
  })

  it('drops a resource once its last cell is cleared', () => {
    expect(toggleGrant('workspace', { runs: ['read'] }, 'runs', 'read')).toEqual({})
  })

  it('ignores cells that are not valid at the level', () => {
    expect(toggleGrant('workspace', {}, 'runs', 'write')).toEqual({})
  })
})

describe('describing grants', () => {
  it('counts only valid cells', () => {
    expect(countGrants('workspace', { workflows: ['read', 'deploy'], runs: ['write'] })).toBe(2)
  })
})
