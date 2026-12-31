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
  askedChoice,
  lacksProjects,
  startOf,
  togglePick,
  whereOf,
} from '../consent-choice'
import type { KeyPermissions } from '../../../types/dashboard/api-keys'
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

const CLI = {
  workspaces: ['read'],
  workflows: ['read', 'write', 'delete'],
} satisfies KeyPermissions

describe('an app that says what it needs', () => {
  const page = (places: ConsentPlace[], existing: unknown = null) => ({ places, existing }) as never

  it('opens on every project they can give, at the widest preset their roles leave', () => {
    expect(startOf(page([sales, workspace, organization]), 'full')).toMatchObject({
      picked: [sales],
      choice: 'full',
    })
    expect(startOf(page([sales, support]), 'full')).toMatchObject({
      picked: [sales, support],
      choice: 'deploy-run',
    })
    expect(startOf(page([sales, platform]), 'full')).toMatchObject({ choice: 'read' })
  })

  it('opens on exactly the permissions it listed, never above their role', () => {
    expect(startOf(page([sales, organization]), CLI)).toEqual({
      picked: [sales],
      choice: 'custom',
      custom: CLI,
    })
    // A viewer in Platform: what both projects allow is reading.
    expect(startOf(page([sales, platform]), CLI)).toMatchObject({
      picked: [sales, platform],
      custom: { workspaces: ['read'], workflows: ['read'] },
    })
  })

  it('opens on the one workspace of someone with no project to give, with what it listed', () => {
    expect(startOf(page([workspace, organization]), CLI)).toEqual({
      picked: [workspace],
      choice: 'custom',
      custom: { workflows: ['read', 'write', 'delete'] },
    })
    expect(startOf(page([workspace]), 'full')).toMatchObject({
      picked: [workspace],
      choice: 'full',
    })
  })

  it('opens on what it listed even where it has more today, so a new sign-in never keeps old access unseen', () => {
    const existing = {
      level: 'project',
      access: 'full',
      permissions: FULL,
      places: [{ key: sales.key, name: 'Sales' }],
    }
    expect(startOf(page([sales, support], existing), CLI)).toMatchObject({
      picked: [sales, support],
      choice: 'custom',
    })
  })

  it('leaves out a project they can’t give, and changes nothing unless asked', () => {
    const closed = { ...support, refusal: 'no' } as ConsentPlace
    expect(startOf(page([sales, closed]), 'full')?.picked).toEqual([sales])
    expect(startOf(page([sales, support]))).toMatchObject({ picked: [sales], choice: 'read' })
  })
})

describe('which apps may ask', () => {
  const local = 'http://127.0.0.1:33418/callback'

  it.each([
    ['http://127.0.0.1:33418/callback', true],
    ['http://[::1]:33418/callback', true],
    ['http://localhost:33418/callback', true],
    ['https://helper.example/callback', false],
    ['https://localhost.helper.example/callback', false],
    ['http://127.0.0.1.helper.example/callback', false],
    ['not an address', false],
  ])('only an app that returns to this computer: %s', (redirect_uri, heard) => {
    expect(readOAuthRequest({ access: 'full', redirect_uri }).asked).toBe(heard ? 'full' : null)
  })

  it('reads a list of permissions, and nothing from a list with anything unknown in it', () => {
    const asked = (access: string) => readOAuthRequest({ access, redirect_uri: local }).asked
    expect(asked('workspaces:read,workflows:read,workflows:write,workflows:delete')).toEqual(CLI)
    expect(asked('workflows:read,secrets:read')).toBeNull()
    expect(asked('workflows:own')).toBeNull()
    expect(asked('workflows')).toBeNull()
    expect(asked('workflows:read:write')).toBeNull()
    expect(asked('__proto__:read')).toBeNull()
    expect(asked('')).toBeNull()
  })

  it('is off unless asked for', () => {
    expect(readOAuthRequest({ redirect_uri: local }).asked).toBeNull()
    expect(readOAuthRequest({ access: 'full' }).asked).toBeNull()
  })
})

describe('the short page', () => {
  it('says in words exactly what is given, and what is left out', () => {
    expect(briefSummary('Acme', [sales, platform], CLI)).toEqual({
      where: '2 projects in Acme',
      names: ['Sales', 'Platform'],
      can: ['See, create, change and delete workflows and functions', 'See workspaces'],
      cannot:
        'It can’t deploy, take down or run workflows and functions, or create, change or delete workspaces. It has no access to run history, variables, Library items or members.',
      capNote: expect.stringMatching(/^Capped at/),
    })
  })

  it('speaks of a cap only when their role took something the app listed', () => {
    // An editor who can't change variables may still give all the command lists; a viewer in Platform may not.
    const { variables: _admins, ...most } = FULL
    const editor = project('ops', 'Ops', 'editor', most)
    expect(briefSummary('Acme', [editor], FULL, 'full').capNote).toMatch(/^Capped at/)
    expect(briefSummary('Acme', [editor], CLI, CLI).capNote).toBeNull()
    expect(
      briefSummary('Acme', [platform], { workspaces: ['read'], workflows: ['read'] }, CLI).capNote,
    ).toMatch(/^Capped at/)
  })

  it('names everything a read-only app can’t do, the same limits together', () => {
    expect(briefSummary('Acme', [sales], READ).cannot).toBe(
      'It can’t create, change, delete, deploy, take down or run workflows and functions, or create, change or delete workspaces, variables or Library items.',
    )
  })

  it('leaves nothing out for full access to one project', () => {
    expect(briefSummary('Acme', [sales], FULL)).toMatchObject({
      where: 'Acme › Sales',
      names: [],
      cannot: null,
      capNote: null,
    })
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

describe('what an app asked for, at the place the person changed to', () => {
  it('gives the same list at another project, never more than was asked', () => {
    expect(askedChoice(sales, CLI)).toEqual({ choice: 'custom', custom: CLI })
  })

  it('takes away what their role at that project can’t give', () => {
    const viewer = askedChoice(platform, CLI)
    expect(viewer.choice).toBe('custom')
    expect(viewer.custom).toEqual({ workspaces: ['read'], workflows: ['read'] })
  })

  it('gives nothing at the organization, where a list about workflows doesn’t apply', () => {
    expect(askedChoice(organization, { workflows: ['read', 'write'] }).custom).toEqual({})
  })

  it('gives the widest ready-made access their role allows when it asked for full', () => {
    expect(askedChoice(sales, 'full').choice).toBe('full')
    expect(askedChoice(platform, 'full').choice).toBe('read')
  })
})

describe('an app that said what it needs, where there is nothing of that to give', () => {
  const page = (places: ConsentPlace[], existing: unknown = null) => ({ places, existing }) as never

  it('is given nothing in an organization with no project, not the organization’s own things', () => {
    expect(startOf(page([organization]), CLI)).toBeNull()
    expect(startOf(page([organization]), 'full')).toBeNull()
  })

  it('is not given an earlier grant on the whole organization instead', () => {
    const existing = {
      access: 'read',
      permissions: presetPermissions('organization', 'read'),
      level: 'organization',
      places: [],
      expiresAt: null,
    }
    expect(startOf(page([organization], existing), CLI)).toBeNull()
  })

  it('still opens on the full page for an app that asked for nothing', () => {
    expect(startOf(page([organization]))).toMatchObject({ picked: [organization], choice: 'read' })
  })
})

describe('an organization with no project yet', () => {
  const viewer: ConsentPlace = { ...organization, role: 'viewer', ceiling: { projects: ['read'] } }

  it.each([
    ['someone who may create one is told to', [organization], true],
    ['someone who may not is not told what the organization holds', [viewer], false],
    ['an organization with a project is not called empty', [organization, sales], false],
    [
      'nor is one whose only project they can’t give',
      [organization, { ...sales, refusal: 'no' }],
      false,
    ],
  ])('%s', (_name, places, expected) => {
    expect(lacksProjects({ places, existing: null })).toBe(expected)
  })
})
