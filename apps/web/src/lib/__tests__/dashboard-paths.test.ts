import { describe, expect, it } from 'vitest'
import {
  accessEditorPath,
  orgSettingsExtensionPath,
  workspaceExtensionPath,
  accountPath,
  dashboardPath,
  invitePath,
  itemPagePath,
  itemPath,
  isOverlayToggle,
  isReservedSlug,
  newItemPath,
  runPath,
  ORG_PAGES,
  orgPath,
  orgDestinationPath,
  orgSettingsPath,
  projectPath,
  projectPagePath,
  projectWorkspacesPath,
  shownAddress,
  shownOrgAddress,
  shownProjectAddress,
  variableDialogPath,
  withOverlay,
  workspacePath,
  workspaceSettingsPath,
} from '../dashboard-paths'

const SALES = { org: 'acme', project: 'project-101', workspace: 'sales' }

describe('dashboard paths', () => {
  it('builds org pages, defaulting to Projects', () => {
    expect(orgPath('acme')).toBe('/acme/projects')
    expect(orgPath('acme', 'whats-new')).toBe('/acme/whats-new')
    expect(orgPath('acme', 'connections')).toBe('/acme/connections')
    expect(orgPath('acme', 'api-keys')).toBe('/acme/api-keys')
    expect(orgSettingsPath('acme')).toBe('/acme/settings/general')
    expect(orgSettingsPath('acme', 'members')).toBe('/acme/settings/members')
  })

  it('sends a stored org link to where that page lives now', () => {
    // Inbox links and release notes still name Connections and API keys as
    // Settings pages; they moved to their own rail items.
    expect(orgDestinationPath('acme', 'connections')).toBe('/acme/connections')
    expect(orgDestinationPath('acme', 'api-keys')).toBe('/acme/api-keys')
    expect(orgDestinationPath('acme', 'members')).toBe('/acme/settings/members')
    expect(orgDestinationPath('acme', 'general')).toBe('/acme/settings/general')
  })

  it('builds project URLs: Workspaces is the project’s own page, above its settings', () => {
    expect(projectPath(SALES)).toBe('/acme/project-101')
    expect(projectWorkspacesPath(SALES)).toBe('/acme/project-101/workspaces')
    expect(projectPagePath(SALES, 'variables')).toBe('/acme/project-101/variables')
  })

  it('builds workspace pages, defaulting to Overview', () => {
    expect(workspacePath(SALES)).toBe('/acme/project-101/sales/overview')
    expect(workspacePath(SALES, 'settings')).toBe('/acme/project-101/sales/settings')
  })

  it('encodes each slug as one path segment', () => {
    expect(workspacePath({ org: 'a/b', project: 'p', workspace: 'w?x' }, 'runs')).toBe(
      '/a%2Fb/p/w%3Fx/runs',
    )
    expect(invitePath('tok/en')).toBe('/invite/tok%2Fen')
    expect(dashboardPath()).toBe('/dashboard')
    expect(accountPath()).toBe('/account/profile')
    expect(accountPath('sessions')).toBe('/account/sessions')
  })
})

describe('reserved slugs', () => {
  it('keeps orgs off the old app’s top-level paths', () => {
    for (const slug of ['dashboard', 'workflows', 'settings', 'sign-in', 'invite', 'choose-org']) {
      expect(isReservedSlug('org', slug)).toBe(true)
    }
    expect(isReservedSlug('org', 'acme')).toBe(false)
  })

  it('keeps projects off the org’s own pages', () => {
    for (const slug of [
      'projects',
      'resources',
      'audit',
      'inbox',
      'whats-new',
      'settings',
      'account',
    ]) {
      expect(isReservedSlug('project', slug)).toBe(true)
    }
    expect(isReservedSlug('project', 'project-101')).toBe(false)
  })

  it('keeps workspaces off the project’s settings path only', () => {
    expect(isReservedSlug('workspace', 'settings')).toBe(true)
    expect(isReservedSlug('workspace', 'workflows')).toBe(false)
  })

  // The lists live in @awaitstep/ir (the API refuses them too); a page added
  // here without a reserved slug would let a project shadow it.
  it('reserves every page name the path builders use', () => {
    for (const page of ORG_PAGES) expect(isReservedSlug('project', page), page).toBe(true)
    for (const page of ['settings', 'account', 'items']) {
      expect(isReservedSlug('project', page), page).toBe(true)
    }
    expect(isReservedSlug('workspace', 'settings')).toBe(true)
    // `/{org}/{project}/workspaces` is the project's page: no workspace can take the slug.
    expect(isReservedSlug('workspace', 'workspaces')).toBe(true)
    for (const page of ['api-playground', 'choose-org', 'invite', 'sign-in']) {
      expect(isReservedSlug('org', page), page).toBe(true)
    }
  })
})

describe('dialog addresses', () => {
  it('opens the access editor for a person, or for adding people to a project', () => {
    expect(accessEditorPath('acme', { userId: 'usr_tom' })).toBe(
      '/acme/settings/members?access=usr_tom',
    )
    expect(accessEditorPath('acme', { addTo: 'project-101' })).toBe(
      '/acme/settings/members?access=add&project=project-101',
    )
  })

  it('opens the variable dialogs on project Variables', () => {
    const p101 = { org: 'acme', project: 'project-101' }
    expect(variableDialogPath(p101, { kind: 'new' })).toBe(
      '/acme/project-101/variables?new=variable',
    )
    expect(variableDialogPath(p101, { kind: 'variable', name: 'SLACK_TOKEN' })).toBe(
      '/acme/project-101/variables?variable=SLACK_TOKEN',
    )
    expect(variableDialogPath({ org: 'acme' }, { kind: 'new' })).toBe(
      '/acme/resources?tab=variables&new=variable',
    )
    expect(variableDialogPath({ org: 'acme' }, { kind: 'variable', name: 'REGION' })).toBe(
      '/acme/resources?tab=variables&variable=REGION',
    )
    expect(
      variableDialogPath({ ...p101, workspace: 'sales' }, { kind: 'variable', name: 'REGION' }),
    ).toBe('/acme/project-101/sales/settings?tab=variables&variable=REGION')
    expect(variableDialogPath({ ...p101, workspace: 'sales' }, { kind: 'new' })).toBe(
      '/acme/project-101/sales/settings?tab=variables&new=variable',
    )
  })
})

describe('workspaceSettingsPath', () => {
  const sales = { org: 'acme', project: 'project-101', workspace: 'sales' }
  it('opens General, a tab, or a tab with its New dialog', () => {
    expect(workspaceSettingsPath(sales)).toBe('/acme/project-101/sales/settings')
    expect(workspaceSettingsPath(sales, 'members')).toBe(
      '/acme/project-101/sales/settings?tab=members',
    )
    expect(workspaceSettingsPath(sales, 'keys', 'key')).toBe(
      '/acme/project-101/sales/settings?tab=keys&new=key',
    )
  })
})

describe('itemPath', () => {
  it('leads a workflow or function row to its editor, under its workspace', () => {
    const slugs = { org: 'acme', project: 'project-101', workspace: 'sales' }
    expect(itemPath(slugs, { id: 'wf_1' })).toBe('/acme/project-101/sales/workflows/wf_1')
    expect(itemPath({ ...slugs, workspace: 'a b' }, { id: 'wf/2' })).toBe(
      '/acme/project-101/a%20b/workflows/wf%2F2',
    )
  })

  it('opens a new workflow on the template picker, and a function or a blank start without it', () => {
    const slugs = { org: 'acme', project: 'project-101', workspace: 'sales' }
    expect(newItemPath(slugs, { id: 'wf_1', kind: 'workflow' })).toBe(
      '/acme/project-101/sales/workflows/wf_1?template=1',
    )
    expect(newItemPath(slugs, { id: 'wf_1', kind: 'workflow' }, { blank: true })).toBe(
      '/acme/project-101/sales/workflows/wf_1',
    )
    expect(newItemPath(slugs, { id: 'fn_1', kind: 'script' })).toBe(
      '/acme/project-101/sales/workflows/fn_1',
    )
  })

  it('puts an item’s own pages and runs beside its editor, encoded', () => {
    const slugs = { org: 'acme', project: 'project-101', workspace: 'sales' }
    expect(itemPagePath(slugs, { id: 'wf_1' }, 'overview')).toBe(
      '/acme/project-101/sales/workflows/wf_1/overview',
    )
    expect(itemPagePath(slugs, { id: 'wf_1' }, 'deploy')).toBe(
      '/acme/project-101/sales/workflows/wf_1/deploy',
    )
    expect(runPath(slugs, { id: 'wf/1' }, 'run 2')).toBe(
      '/acme/project-101/sales/workflows/wf%2F1/runs/run%202',
    )
  })

  it('opens and closes the Inbox or What’s new over the page, keeping its query', () => {
    expect(withOverlay('/acme/resources?tab=variables', 'inbox')).toBe(
      '/acme/resources?tab=variables&open=inbox',
    )
    expect(withOverlay('/acme/projects?open=inbox', 'whats-new')).toBe(
      '/acme/projects?open=whats-new',
    )
    expect(withOverlay('/acme/resources?tab=variables&open=inbox', null)).toBe(
      '/acme/resources?tab=variables',
    )
    expect(withOverlay('/acme/projects?open=inbox', null)).toBe('/acme/projects')
    // A fragment stays after the query, and doesn't leak into a param.
    expect(withOverlay('/acme/resources#nodes', 'inbox')).toBe('/acme/resources?open=inbox#nodes')
    expect(withOverlay('/acme/resources?tab=variables#x', 'inbox')).toBe(
      '/acme/resources?tab=variables&open=inbox#x',
    )
    expect(withOverlay('/acme/resources?tab=nodes', 'marketplace')).toBe(
      '/acme/resources?tab=nodes&open=marketplace',
    )
  })
})

describe('isOverlayToggle', () => {
  const PAGE = '/acme/project/p/sales/workflows/wf_1'
  const at = (pathname: string, search: Record<string, unknown> = {}) => ({ pathname, search })

  it('recognises opening and closing an overlay on the same page', () => {
    expect(
      isOverlayToggle(
        at(PAGE, { view: 'canvas' }),
        at(PAGE, { view: 'canvas', open: 'marketplace' }),
      ),
    ).toBe(true)
    expect(
      isOverlayToggle(
        at(PAGE, { open: 'marketplace', view: 'canvas' }),
        at(PAGE, { view: 'canvas' }),
      ),
    ).toBe(true)
    // A different overlay is still the same page underneath.
    expect(
      isOverlayToggle(
        at(PAGE, { view: 'canvas', open: 'inbox' }),
        at(PAGE, { view: 'canvas', open: 'marketplace' }),
      ),
    ).toBe(true)
  })

  it('does not mistake a page, view or version change for an overlay', () => {
    expect(
      isOverlayToggle(
        at(PAGE, { view: 'canvas' }),
        at('/acme/project/p/sales/workflows/wf_2', { view: 'canvas', open: 'marketplace' }),
      ),
    ).toBe(false)
    expect(
      isOverlayToggle(at(PAGE, { view: 'canvas' }), at(PAGE, { view: 'ide', open: 'marketplace' })),
    ).toBe(false)
    expect(
      isOverlayToggle(
        at(PAGE, { view: 'canvas', version: 'v1' }),
        at(PAGE, { view: 'canvas', version: 'v2', open: 'marketplace' }),
      ),
    ).toBe(false)
  })
})

describe('extension page addresses', () => {
  const SALES = { org: 'acme', project: 'project-101', workspace: 'sales' }

  it('puts a workspace page under ext/{id}, and a settings tab under settings/ext/{id}', () => {
    expect(workspaceExtensionPath(SALES, 'x', 'history')).toBe(
      '/acme/project-101/sales/ext/x/history',
    )
    expect(orgSettingsExtensionPath('acme', 'x', 'usage')).toBe('/acme/settings/ext/x/usage')
    expect(orgSettingsExtensionPath('acme', 'x', '')).toBe('/acme/settings/ext/x')
  })

  it('drops empty segments and encodes each one', () => {
    expect(workspaceExtensionPath(SALES, 'x', '/a//b c/')).toBe(
      '/acme/project-101/sales/ext/x/a/b%20c',
    )
    expect(orgSettingsExtensionPath('a/b', 'x', 'q?')).toBe('/a%2Fb/settings/ext/x/q%3F')
  })
})

describe('shown addresses', () => {
  it.each([
    ['an org', () => shownOrgAddress('acme', 'app.example.com'), 'app.example.com/acme'],
    ['an org not named yet', () => shownOrgAddress('', 'app.example.com'), 'app.example.com/…'],
    [
      'a project',
      () => shownProjectAddress('acme', 'billing', 'localhost:8080'),
      'localhost:8080/acme/billing',
    ],
    [
      'a project not named yet',
      () => shownProjectAddress('acme', '', 'localhost:8080'),
      'localhost:8080/acme/…',
    ],
    ['a prefix', () => shownAddress('/acme/', 'app.example.com'), 'app.example.com/acme/'],
  ])('shows %s under the host given', (_label, address, expected) => {
    expect(address()).toBe(expected)
  })

  it('never falls back to a fixed host when there is no page to read one from', () => {
    expect(shownOrgAddress('acme')).toBe('/acme')
  })
})
