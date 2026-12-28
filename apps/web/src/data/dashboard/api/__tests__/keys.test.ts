import { describe, expect, it } from 'vitest'
import type { KeyTableRow } from '@awaitstep/ir'
import {
  expiresAtOf,
  toApiKey,
  toCreateKeyRequest,
  toCreatedKey,
  toKeyTable,
  toWorkspaceKeyCount,
} from '../keys'

const row: KeyTableRow = {
  id: 'key_1',
  level: 'workspace',
  name: 'Sales CI',
  source: 'key',
  keyPrefix: 'ask_abcd',
  keySuffix: 'a71d',
  permissions: { workflows: ['read', 'deploy', 'run'] },
  createdByName: 'Tom Okafor',
  mine: false,
  lastUsedAt: null,
  expiresAt: null,
  reaches: { count: 1, first: ['Sales'] },
}

describe('key rows → records', () => {
  it('shows the prefix and suffix as the tables draw them, and who made it', () => {
    expect(toApiKey(row)).toEqual({
      id: 'key_1',
      level: 'workspace',
      name: 'Sales CI',
      source: 'key',
      prefix: 'ask_abcd…a71d',
      permissions: { workflows: ['read', 'deploy', 'run'] },
      createdByName: 'Tom Okafor',
      mine: false,
      lastUsedAt: null,
      expiresAt: null,
      reaches: { count: 1, first: ['Sales'] },
    })
    // A key minted before B3 has no suffix; someone who can't manage keys isn't sent one.
    expect(toApiKey({ ...row, keySuffix: undefined }).prefix).toBe('ask_abcd…')
    expect(toApiKey({ ...row, createdByName: null }).createdByName).toBe('')
  })

  it('joins the loaded pages, with the counts the first one brought', () => {
    const table = toKeyTable([
      { data: [row], nextCursor: 'c2', counts: { total: 2, active: 1 } },
      { data: [{ ...row, id: 'key_2' }], nextCursor: null, counts: null },
    ])
    expect(table.keys.map((k) => k.id)).toEqual(['key_1', 'key_2'])
    expect(table).toMatchObject({ total: 2, active: 1 })
  })

  it('shapes a workspace’s key count', () => {
    const workspace = { id: 'ws_sales', slug: 'sales', name: 'Sales', colour: 'blue' }
    expect(toWorkspaceKeyCount({ workspace, count: 2 })).toEqual({ workspace, count: 2 })
  })

  it('keeps the secret apart from the record, once', () => {
    const { name, level, permissions } = row
    const created = toCreatedKey({ name, level, permissions, key: 'ask_secret' })
    expect(created).toEqual({ key: { name, level, permissions }, secret: 'ask_secret' })
  })

  it.each([
    ['1h', '2026-10-29T13:00:00.000Z'],
    ['12h', '2026-10-30T00:00:00.000Z'],
    ['1d', '2026-10-30T12:00:00.000Z'],
    ['7d', '2026-11-05T12:00:00.000Z'],
  ] as const)('turns the %s preset into the instant that far from now', (preset, at) => {
    expect(expiresAtOf(preset, new Date('2026-10-29T12:00:00.000Z'))).toBe(at)
  })

  it('sends a picked date and time as that instant', () => {
    const at = new Date('2027-01-15T09:30:00.000Z')
    expect(expiresAtOf({ at }, new Date('2026-10-29T12:00:00.000Z'))).toBe(
      '2027-01-15T09:30:00.000Z',
    )
  })

  it('addresses the create call at the home and turns the expiry choice into an instant', () => {
    const now = new Date('2026-10-29T12:00:00.000Z')
    expect(expiresAtOf('30d', now)).toBe('2026-11-28T12:00:00.000Z')
    expect(expiresAtOf('never', now)).toBeNull()
    // A single-workspace key is addressed at its workspace, with no set in the body.
    expect(
      toCreateKeyRequest('acme', {
        level: 'workspace',
        project: 'project-101',
        workspace: 'sales',
        name: ' CI ',
        expires: 'never',
        permissions: { workflows: ['run'] },
      }),
    ).toEqual({
      slugs: { org: 'acme', project: 'project-101', workspace: 'sales' },
      body: {
        name: 'CI',
        level: 'workspace',
        permissions: { workflows: ['run'] },
        expiresAt: null,
      },
    })
    // A multi-project key minted at the org carries its picked projectIds and no project slug.
    expect(
      toCreateKeyRequest('acme', {
        level: 'project',
        name: 'Platform',
        expires: 'never',
        permissions: { workflows: ['read'] },
        projectIds: ['prj_101', 'prj_mk'],
      }),
    ).toEqual({
      slugs: { org: 'acme', project: undefined, workspace: undefined },
      body: {
        name: 'Platform',
        level: 'project',
        permissions: { workflows: ['read'] },
        expiresAt: null,
        projectIds: ['prj_101', 'prj_mk'],
      },
    })
  })
})
