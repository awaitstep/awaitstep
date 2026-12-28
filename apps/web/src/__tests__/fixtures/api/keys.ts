import type { KeyTablePage, KeyTableRow } from '@awaitstep/ir'
import type { ApiWorkspaceKeyCount } from '../../../lib/dashboard-api'
import type { KeyRow, KeyScopeRow, SeedDb } from '../seed/rows'
import { AMA } from '../seed/people'

// The access keys tables as an org admin (Ama) reads them, projected from
// the seed. A key reaches a set of projects or workspaces; its home (where it
// is listed as "own") is the org, or the one project or workspace it reaches.

function isLive(key: KeyRow, now: Date): boolean {
  return key.expiresAt === null || new Date(key.expiresAt) > now
}

function homeOf(seed: SeedDb, key: KeyRow): { kind: 'org' | 'project' | 'workspace'; id: string } {
  if (key.level === 'organization') return { kind: 'org', id: key.orgId }
  if (key.level === 'project') {
    return key.projectScopes.length === 1
      ? { kind: 'project', id: key.projectScopes[0]!.id }
      : { kind: 'org', id: key.orgId }
  }
  if (key.workspaceScopes.length === 1) return { kind: 'workspace', id: key.workspaceScopes[0]!.id }
  const workspace = seed.workspaces.find((w) => w.id === key.workspaceScopes[0]!.id)!
  return { kind: 'project', id: workspace.projectId }
}

const live = (scopes: KeyScopeRow[], id: string) =>
  scopes.some((s) => s.id === id && s.revokedAt === null)

/** One key as a table lists it. */
export function keyRow(seed: SeedDb, key: KeyRow): KeyTableRow {
  const [keyPrefix, keySuffix] = key.prefix.split('…')
  const reached = [
    ...seed.projects.filter((p) => live(key.projectScopes, p.id)),
    ...seed.workspaces.filter((w) => live(key.workspaceScopes, w.id)),
  ]
  const names = reached.map((place) => place.name).sort()
  return {
    id: key.id,
    level: key.level,
    name: key.name,
    source: 'key',
    keyPrefix: keyPrefix!,
    ...(keySuffix ? { keySuffix } : {}),
    permissions: key.permissions,
    createdByName: seed.people.find((p) => p.id === key.createdBy)?.name ?? null,
    mine: key.createdBy === AMA,
    lastUsedAt: key.lastUsedAt,
    expiresAt: key.expiresAt,
    reaches: { count: names.length, first: names.slice(0, 2) },
  }
}

function table(seed: SeedDb, keys: KeyRow[], now: Date): KeyTablePage {
  return {
    data: keys.map((key) => keyRow(seed, key)),
    nextCursor: null,
    counts: { total: keys.length, active: keys.filter((key) => isLive(key, now)).length },
  }
}

function homedAt(seed: SeedDb, kind: 'org' | 'project' | 'workspace', id: string): KeyRow[] {
  return seed.keys.filter((key) => {
    const home = homeOf(seed, key)
    return home.kind === kind && home.id === id
  })
}

export function orgKeys(seed: SeedDb, orgId: string, now: Date): KeyTablePage {
  return table(seed, homedAt(seed, 'org', orgId), now)
}

export function projectKeys(
  seed: SeedDb,
  projectId: string,
  which: 'own' | 'reaching',
  now: Date,
): KeyTablePage {
  if (which === 'own') return table(seed, homedAt(seed, 'project', projectId), now)
  const reaching = seed.keys.filter(
    (k) =>
      k.level === 'project' &&
      k.projectScopes.length > 1 &&
      isLive(k, now) &&
      live(k.projectScopes, projectId),
  )
  return table(seed, reaching, now)
}

export function workspaceKeyCounts(seed: SeedDb, projectId: string): ApiWorkspaceKeyCount[] {
  return seed.workspaces
    .filter((w) => w.projectId === projectId)
    .map(({ id, slug, name, colour }) => ({
      workspace: { id, slug, name, colour },
      count: seed.keys.filter((k) => k.level === 'workspace' && live(k.workspaceScopes, id)).length,
    }))
    .filter((w) => w.count > 0)
}

export function workspaceKeys(
  seed: SeedDb,
  workspaceId: string,
  which: 'own' | 'shared' | 'project',
  now: Date,
): KeyTablePage {
  if (which === 'own') return table(seed, homedAt(seed, 'workspace', workspaceId), now)
  const { projectId } = seed.workspaces.find((w) => w.id === workspaceId)!
  const reaching = seed.keys.filter(
    (k) =>
      isLive(k, now) &&
      (which === 'shared'
        ? k.level === 'workspace' &&
          k.workspaceScopes.length > 1 &&
          live(k.workspaceScopes, workspaceId)
        : k.level === 'project' && live(k.projectScopes, projectId)),
  )
  return table(seed, reaching, now)
}
