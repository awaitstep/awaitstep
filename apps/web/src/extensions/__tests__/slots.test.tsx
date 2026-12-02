import type { AnyRouteMatch } from '@tanstack/react-router'
import { fireEvent, render, screen, within } from '@testing-library/react'
import type { ReactNode } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { DynamicFields } from '../../components/canvas/dynamic-fields'
import { OrgSettingsIntro } from '../../components/org-settings/org-settings-intro'
import { EditorScopeProvider } from '../../contexts/editor-scope-context'
import { useInstanceStore } from '../../stores/instance-store'
import { EditorExtensions } from '../editor-extensions'
import {
  extensionPageHead,
  ExtensionOrgPage,
  ExtensionSettingsPage,
  ExtensionWorkspacePage,
  IntegrationsPage,
  integrationsPageHead,
} from '../extension-pages'

// The package a wrapping workspace would install, plugged in here.
vi.mock('virtual:awaitstep/extensions', async () => {
  const { testExtension } = await import('./fixtures/test-extension')
  return { default: [testExtension] }
})
vi.mock('../../components/navigation/dashboard-shell', () => ({
  PageNotFound: () => <p>Page not found</p>,
}))
vi.mock('../../components/org-settings/use-org-scope', () => ({
  useOrgScope: (org: string) => ({
    org: { id: 'org_1', slug: org, name: 'Acme Inc' },
    viewerRole: 'member',
  }),
}))
// The shell resolved the workspace before the page rendered; the page reads that answer.
let lookup: unknown = null
vi.mock('../../data/dashboard/place', () => ({
  usePlace: () => lookup,
  useWorkspacePlace: () => lookup,
}))
let itemIds: unknown = null
vi.mock('../../contexts/api-client-context', () => ({ useItemApiScope: () => itemIds }))

const IDS = { organizationId: 'org_1', projectId: 'prj_1', workspaceId: 'ws_1' }
const FOUND = {
  found: true,
  org: { org: { id: 'org_1' } },
  project: { project: { id: 'prj_1' } },
  workspace: { workspace: { id: 'ws_1' }, viewerRole: 'editor' },
}

const SALES = { org: 'acme', project: 'project-101', workspace: 'sales' }

function inWorkspace(children: ReactNode) {
  return <EditorScopeProvider value={SALES}>{children}</EditorScopeProvider>
}

function enable(...features: string[]) {
  useInstanceStore.setState({ features })
}

beforeEach(() => {
  enable()
  lookup = FOUND
  itemIds = IDS
})

describe('editor top bar slot', () => {
  it('renders nothing while the instance does not list the extension', () => {
    const { container } = render(
      inWorkspace(<EditorExtensions slot="canvas.toolbar" workflowId="wf_1" canEdit />),
    )
    expect(container).toBeEmptyDOMElement()
  })

  it('renders the extension’s control with the workflow and its scope once listed', () => {
    enable('test-ext')
    render(inWorkspace(<EditorExtensions slot="ide.toolbar" workflowId="wf_1" canEdit={false} />))
    const button = screen.getByRole('button', { name: 'Assist wf_1 in acme/project-101/sales' })
    expect(button).toHaveAttribute('data-can-edit', 'false')
    expect(button).toHaveAttribute('data-kind', 'unknown')
    expect(button).toHaveAttribute('data-workspace-id', 'ws_1')
  })

  it('renders the extension’s section on a workflow’s Overview', () => {
    enable('test-ext')
    render(
      inWorkspace(
        <EditorExtensions slot="workflow.overview" workflowId="wf_1" canEdit kind="script" />,
      ),
    )
    const section = screen.getByRole('button', { name: 'Assist wf_1 in acme/project-101/sales' })
    expect(section).toHaveAttribute('data-can-edit', 'true')
    // The Overview knows whether it is a function; the editors' toolbars do not say.
    expect(section).toHaveAttribute('data-kind', 'script')
  })

  it('renders nothing until the workspace’s ids are known', () => {
    enable('test-ext')
    itemIds = null
    const { container } = render(
      inWorkspace(<EditorExtensions slot="canvas.toolbar" workflowId="wf_1" canEdit />),
    )
    expect(container).toBeEmptyDOMElement()
  })

  it('renders nothing outside a workspace URL', () => {
    enable('test-ext')
    const { container } = render(
      <EditorExtensions slot="canvas.toolbar" workflowId="wf_1" canEdit />,
    )
    expect(container).toBeEmptyDOMElement()
  })
})

describe('node field control slot', () => {
  const schema = {
    account: { type: 'string', label: 'Account', control: 'account-picker' },
    unknown: { type: 'string', label: 'Other', control: 'nobody-has-this' },
  } as const
  const fields = (onChange = vi.fn()) => (
    <DynamicFields
      configSchema={schema}
      data={{ account: 'main', unknown: 'x' }}
      onChange={onChange}
    />
  )

  it('draws a field with the enabled extension’s control, which sets the field’s value', () => {
    enable('test-ext')
    const onChange = vi.fn()
    render(inWorkspace(fields(onChange)))
    // The field's own label names the control.
    const control = screen.getByLabelText('Account')
    expect(control).toHaveTextContent('Account main of acme')
    expect(control).toHaveAttribute('data-project-id', 'prj_1')
    fireEvent.click(control)
    expect(onChange).toHaveBeenCalledWith('account', 'picked')
    // A control no extension has: the field's plain input.
    expect(screen.getByLabelText('Other')).toHaveValue('x')
  })

  it.each([
    ['the extension is not enabled', () => undefined, true],
    ['the workspace’s ids are not known', () => ((itemIds = null), enable('test-ext')), true],
    ['there is no workspace', () => enable('test-ext'), false],
  ])('draws the plain input while %s', (_why, arrange, scoped) => {
    arrange()
    render(scoped ? inWorkspace(fields()) : fields())
    expect(screen.getByLabelText('Account')).toHaveValue('main')
  })
})

describe('org settings tabs slot', () => {
  const ORG = { slug: 'acme', name: 'Acme Inc' }

  function tabs() {
    return within(screen.getByRole('navigation', { name: 'Settings sections' }))
      .getAllByRole('link')
      .map((tab) => [tab.textContent, tab.getAttribute('href')])
  }

  it('shows only the built-in tabs while the extension is not listed', () => {
    render(<OrgSettingsIntro org={ORG} section="general" />)
    expect(tabs()).toEqual([
      ['General', '/acme/settings/general'],
      ['Members', '/acme/settings/members'],
    ])
  })

  it('adds the extension’s tab after the built-in ones, marked on its page', () => {
    enable('test-ext')
    render(<OrgSettingsIntro org={ORG} section="ext:test-ext/usage" />)
    expect(tabs()).toEqual([
      ['General', '/acme/settings/general'],
      ['Members', '/acme/settings/members'],
      ['Usage', '/acme/settings/ext/test-ext/usage'],
    ])
    expect(screen.getByRole('link', { name: 'Usage' })).toHaveAttribute('aria-current', 'page')
  })
})

describe('extension pages', () => {
  it('render the workspace page in its scope once the extension is listed', () => {
    enable('test-ext')
    render(<ExtensionWorkspacePage slugs={SALES} splat="test-ext/history" />)
    expect(screen.getByText('History of acme/project-101/sales (ws_1, editor)')).toBeInTheDocument()
  })

  it('hand a nested page the rest of its URL', () => {
    enable('test-ext')
    render(<ExtensionWorkspacePage slugs={SALES} splat="test-ext/history/r_1" />)
    expect(
      screen.getByText('History of acme/project-101/sales (ws_1, editor) at r_1'),
    ).toBeInTheDocument()
  })

  it('render the settings page under Org Settings’ tabs', () => {
    enable('test-ext')
    render(<ExtensionSettingsPage org="acme" splat="test-ext/usage" />)
    expect(screen.getByRole('heading', { name: 'Settings' })).toBeInTheDocument()
    expect(screen.getByText('Usage of acme (org_1) as member')).toBeInTheDocument()
  })

  it('render the org page on its own, without Org Settings’ tabs', () => {
    enable('test-ext')
    render(<ExtensionOrgPage org="acme" splat="test-ext/billing" />)
    expect(screen.getByText('Billing of acme (org_1) as member')).toBeInTheDocument()
    expect(screen.queryByRole('heading', { name: 'Settings' })).toBeNull()
  })

  it('render Integrations from the enabled extension’s org.integrations', () => {
    enable('test-ext')
    render(<IntegrationsPage org="acme" />)
    expect(screen.getByText('Integrations of acme (org_1) as member')).toBeInTheDocument()
  })

  it('find no Integrations page while no enabled extension draws it', () => {
    render(<IntegrationsPage org="acme" />)
    expect(screen.getByText('Page not found')).toBeInTheDocument()
    expect(screen.queryByText(/Integrations of/)).toBeNull()
  })

  it('find no org page in the settings scope, nor a settings page at org level', () => {
    enable('test-ext')
    render(
      <>
        <ExtensionSettingsPage org="acme" splat="test-ext/billing" />
        <ExtensionOrgPage org="acme" splat="test-ext/usage" />
        <ExtensionOrgPage org="acme" splat="other/integrations" />
      </>,
    )
    expect(screen.getAllByText('Page not found')).toHaveLength(3)
  })

  it('are not found while the extension is not listed, whatever the path', () => {
    render(<ExtensionWorkspacePage slugs={SALES} splat="test-ext/history" />)
    expect(screen.getByText('Page not found')).toBeInTheDocument()
    expect(screen.queryByText(/History of/)).toBeNull()
  })

  it('are not found at a path the extension has no page for, or in the other scope', () => {
    enable('test-ext')
    render(
      <>
        <ExtensionWorkspacePage slugs={SALES} splat="test-ext/usage" />
        <ExtensionSettingsPage org="acme" splat="test-ext/history" />
        <ExtensionWorkspacePage slugs={SALES} splat="other/history" />
      </>,
    )
    expect(screen.getAllByText('Page not found')).toHaveLength(3)
  })
})

describe('extension page head', () => {
  function matches(features: string[]) {
    return [
      { routeId: '__root__', loaderData: undefined },
      { routeId: '/_authed', loaderData: { features } },
    ] as unknown as AnyRouteMatch[]
  }

  it('titles the page from the features the layout loaded', () => {
    expect(extensionPageHead('workspace', 'test-ext/history', matches(['test-ext']))).toEqual({
      meta: [{ title: 'Assistant history · AwaitStep' }],
    })
  })

  it('titles Integrations from an enabled extension’s org.integrations, else not found', () => {
    expect(integrationsPageHead(matches(['test-ext']))).toEqual({
      meta: [{ title: 'Integrations · AwaitStep' }],
    })
    expect(integrationsPageHead(matches([]))).toEqual({
      meta: [{ title: 'Page not found · AwaitStep' }],
    })
  })

  it('titles it not found while the extension is not listed', () => {
    expect(extensionPageHead('workspace', 'test-ext/history', matches([]))).toEqual({
      meta: [{ title: 'Page not found · AwaitStep' }],
    })
    expect(extensionPageHead('org-settings', 'test-ext/usage', [])).toEqual({
      meta: [{ title: 'Page not found · AwaitStep' }],
    })
  })

  it('titles an org page by its own title', () => {
    expect(extensionPageHead('org', 'test-ext/billing', matches(['test-ext']))).toEqual({
      meta: [{ title: 'Billing · AwaitStep' }],
    })
  })
})
