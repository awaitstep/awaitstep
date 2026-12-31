import { describe, expect, it } from 'vitest'
import { presetPermissions } from '@awaitstep/ir'
import {
  briefSummary,
  readOAuthRequest,
  choiceAfterPick,
  capLine,
  describeExisting,
  permissionsFor,
  pickedPlace,
  reachLine,
  reachTags,
  startOf,
  togglePick,
  whereOf,
} from '../consent-choice'
import type { ConsentPlace } from '../grant-request'

const FULL = presetPermissions('project', 'full')
const READ = presetPermissions('project', 'read')
const DEPLOY = presetPermissions('project', 'deploy-run')

const project = (
  id: string,
  name: string,
  role: ConsentPlace['role'] = 'admin',
  ceiling = FULL,
): ConsentPlace => ({
  key: `p:${id}`,
  level: 'project',
  name,
  projectId: id,
  projectName: name,
  workspaceId: null,
  path: id,
  refusal: null,
  ceiling,
  role,
})
const sales = project('sales', 'Sales')
const support = project('support', 'Support', 'editor', DEPLOY)
const platform = project('platform', 'Platform', 'viewer', READ)
const workspace: ConsentPlace = {
  ...sales,
  key: 'w:eu',
  level: 'workspace',
  name: 'EU',
  workspaceId: 'eu',
}
const organization: ConsentPlace = {
  ...sales,
  key: 'org',
  level: 'organization',
  name: 'Whole organization',
  projectId: null,
  ceiling: presetPermissions('organization', 'full'),
}

describe('an app that asks to start on everything', () => {
  const page = (places: ConsentPlace[]) => ({ places, existing: null }) as never

  it('opens on every project they can give, at the widest preset their roles leave', () => {
    expect(startOf(page([sales, workspace, organization]), true)).toMatchObject({
      picked: [sales],
      choice: 'full',
    })
    expect(startOf(page([sales, support]), true)).toMatchObject({
      picked: [sales, support],
      choice: 'deploy-run',
    })
    expect(startOf(page([sales, platform]), true)).toMatchObject({ choice: 'read' })
  })

  it('leaves out a project they can’t give, and changes nothing unless asked', () => {
    const closed = { ...support, refusal: 'no' } as ConsentPlace
    expect(startOf(page([sales, closed]), true)?.picked).toEqual([sales])
    expect(startOf(page([sales, support]))).toMatchObject({ picked: [sales], choice: 'read' })
  })
})

describe('which apps may ask to start on everything', () => {
  it.each([
    ['http://127.0.0.1:33418/callback', true],
    ['http://[::1]:33418/callback', true],
    ['http://localhost:33418/callback', true],
    ['https://helper.example/callback', false],
    ['https://localhost.helper.example/callback', false],
    ['http://127.0.0.1.helper.example/callback', false],
    ['not an address', false],
  ])('only an app that returns to this computer: %s', (redirect_uri, startFull) => {
    expect(readOAuthRequest({ access: 'full', redirect_uri }).startFull).toBe(startFull)
  })

  it('is off unless asked for', () => {
    expect(readOAuthRequest({ redirect_uri: 'http://127.0.0.1:33418/callback' }).startFull).toBe(
      false,
    )
    expect(readOAuthRequest({ access: 'full' }).startFull).toBe(false)
  })
})

describe('the short page', () => {
  it('says what is given and where, naming the projects it counts', () => {
    expect(briefSummary('Acme', [sales, platform], 'full', 0)).toMatchObject({
      access: 'Full access',
      where: '2 projects in Acme',
      names: ['Sales', 'Platform'],
    })
    expect(briefSummary('Acme', [sales], 'full', 0)).toEqual({
      access: 'Full access',
      means: 'Create, change, delete, deploy and run.',
      where: 'Acme › Sales',
      names: [],
      capNote: null,
    })
  })

  it('says so when their role caps what is given', () => {
    const capped = briefSummary('Acme', [support], 'full', 0)
    expect(capped.means).toBe('Everything your role allows here.')
    expect(capped.capNote).toMatch(/^Capped at what you can do as an Editor/)
  })
})

describe('picking where an app works', () => {
  it('never widens a ticked preset when a project with a lower role is unticked', () => {
    // An editor: everything but the last resource Full access holds.
    const editor = project(
      'ops',
      'Ops',
      'editor',
      Object.fromEntries(Object.entries(FULL).slice(0, -1)),
    )
    const both = pickedPlace([sales, editor])!
    const had = permissionsFor(both, 'full', {})
    // Full access was capped at the lower role; alone in Sales it would reach further.
    expect(choiceAfterPick(both, sales, 'full', {})).toEqual({ choice: 'custom', custom: had })
    // Adding a project can only lower a preset, so it stays ticked.
    expect(choiceAfterPick(sales, both, 'full', {}).choice).toBe('full')
    // With every project unticked, the next one ticked starts at Read only.
    expect(choiceAfterPick(null, sales, 'full', {}).choice).toBe('read')
    // Nothing is gained between two places with the same role.
    const twin = project('twin', 'Twin')
    expect(choiceAfterPick(pickedPlace([sales, twin])!, sales, 'full', {}).choice).toBe('full')
  })

  it('ticks and unticks projects beside each other', () => {
    expect(togglePick([sales], support)).toEqual([sales, support])
    expect(togglePick([sales, support], sales)).toEqual([support])
    expect(togglePick([sales], sales)).toEqual([])
  })

  it.each([
    ['a workspace replaces ticked projects', [sales, support], workspace, [workspace]],
    ['the organization replaces ticked projects', [sales, support], organization, [organization]],
    ['a project replaces a picked workspace', [workspace], support, [support]],
  ])('never makes a mix: %s', (_what, picked, clicked, next) => {
    expect(togglePick(picked, clicked)).toEqual(next)
  })

  it('gives several projects what every one of their ceilings allows, never more', () => {
    expect(pickedPlace([sales, support])?.ceiling).toEqual(DEPLOY)
    expect(pickedPlace([sales, support, platform])?.ceiling).toEqual(READ)
    expect(pickedPlace([sales])).toBe(sales)
    expect(pickedPlace([])).toBeNull()
  })
})

describe('what the page opens on', () => {
  const places = [sales, support, platform, organization]
  const existing = {
    access: 'deploy-run' as const,
    permissions: DEPLOY,
    level: 'project' as const,
    places: [
      { key: 'p:sales', name: 'Sales' },
      { key: 'p:support', name: 'Support' },
    ],
    expiresAt: null,
  }

  it('opens on the projects the app has, with the access it has, so adding one does not lower it', () => {
    expect(startOf({ places, existing })).toMatchObject({
      picked: [sales, support],
      choice: 'deploy-run',
    })
  })

  it('leaves out a project the person can no longer give', () => {
    const gone = { ...support, refusal: 'You can’t give access here', ceiling: {} }
    expect(startOf({ places: [sales, gone], existing })?.picked).toEqual([sales])
  })

  it('opens on the first place, Read only, for an app that has nothing', () => {
    expect(startOf({ places, existing: null })).toMatchObject({ picked: [sales], choice: 'read' })
    expect(startOf({ places: [], existing: null })).toBeNull()
  })
})

describe('the lines around the picker', () => {
  const four = [sales, support, platform, project('data', 'Data')]

  it.each([
    [[sales], 'Every workspace in Sales, including new ones.', []],
    [
      [sales, support, platform],
      'Every workspace in Sales, Support and Platform, including new workspaces.',
      [],
    ],
    [
      four,
      'Every workspace in 4 projects, including new workspaces.',
      ['Sales', 'Support', 'Platform', 'Data'],
    ],
    [[], null, []],
  ])('says where it reaches', (picked, line, tags) => {
    expect(reachLine(picked)).toBe(line)
    expect(reachTags(picked)).toEqual(tags)
  })

  it.each([
    [[sales, project('data', 'Data')], null],
    [[sales, support], 'Capped at what you can do in Support, where you’re an Editor.'],
    [
      [support, project('ops', 'Ops', 'editor', DEPLOY)],
      'Capped at what you can do in Support and Ops, where you’re an Editor.',
    ],
    [[sales, support, platform], 'Capped at your role in each project.'],
    [
      [platform],
      'Capped at what you can do as a Viewer. Changing variables and settings stays with admins.',
    ],
  ])('names what caps the access', (picked, line) => {
    expect(capLine(picked)).toBe(line)
  })

  it('names the places after Allow and in the existing access', () => {
    expect(whereOf('Acme', [support, platform])).toBe('Acme › Support and Platform')
    expect(whereOf('Acme', [workspace])).toBe('Acme › Sales › EU')
    const base = {
      access: 'read' as const,
      permissions: READ,
      level: 'project' as const,
      expiresAt: null,
    }
    const named = (names: string[]) =>
      describeExisting({ ...base, places: names.map((name) => ({ key: name, name })) }).place
    expect(named(['Sales', 'Support'])).toBe('Sales and Support')
    expect(named(['A', 'B', 'C', 'D'])).toBe('4 projects')
    expect(describeExisting({ ...base, level: 'organization', places: [] }).place).toBe(
      'the whole organization',
    )
  })
})
