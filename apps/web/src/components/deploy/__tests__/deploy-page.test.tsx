import type { ReactNode } from 'react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { ItemDeployAccounts, ItemDeployLive } from '@awaitstep/ir'
import type { DeploymentConfigUiSchema, ProviderCapabilities } from '@awaitstep/codegen'
import {
  cloudflareDefaultDeploymentConfig,
  cloudflareDeploymentConfigUiSchema,
} from '@awaitstep/provider-cloudflare'
import { useInstanceStore } from '../../../stores/instance-store'
import { resetProviderCapabilities } from '../../../hooks/use-provider-capabilities'
import type * as ApiClient from '../../../lib/api-client'

vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn(), info: vi.fn() } }))
const getItemDeployAccounts = vi.hoisted(() => vi.fn())
const getItemDeploySettings = vi.hoisted(() => vi.fn())
const getDeployConfigPreview = vi.hoisted(() => vi.fn())
const getProviders = vi.hoisted(() => vi.fn())
vi.mock('../../../lib/api-client', async (original) => ({
  ...(await original<typeof ApiClient>()),
  api: { getItemDeployAccounts, getItemDeploySettings, getDeployConfigPreview, getProviders },
}))

// The stream itself is the hook's; the page only reads its state.
const stream = vi.hoisted(() => ({
  state: 'idle' as 'idle' | 'deploying' | 'success' | 'error' | 'cancelled',
  progress: null,
  error: null as string | null,
  result: null as { url?: string } | null,
  reachedStage: null as string | null,
  startedAt: null as number | null,
  finishedAt: null as number | null,
  failure: null as 'server' | 'connection' | null,
  startDeploy: vi.fn(),
  retry: vi.fn(),
  canCancel: false,
  cancelPending: false,
  cancelling: false,
  cancelDeploy: vi.fn(),
}))
const streamSignal = vi.hoisted(() => ({ n: 0, listeners: new Set<() => void>() }))
vi.mock('../../../hooks/use-deploy-stream', async () => {
  const React = await import('react')
  function subscribe(listener: () => void) {
    streamSignal.listeners.add(listener)
    return () => streamSignal.listeners.delete(listener)
  }
  return {
    useDeployStream: () => {
      React.useSyncExternalStore(subscribe, () => streamSignal.n)
      return stream
    },
  }
})

/** Moves the mocked deploy on, re-rendering the page as the real hook's state would. */
function setStream(patch: Partial<typeof stream>) {
  Object.assign(stream, patch)
  streamSignal.n++
  streamSignal.listeners.forEach((listener) => listener())
}
vi.mock('../../navigation/router-shell-link', () => ({
  RouterShellLink: ({ href, children, ...rest }: { href: string; children: ReactNode }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}))

import { useOrgStore } from '../../../stores/org-store'
import { DeployPage } from '../deploy-page'
import { EditorScopeProvider } from '../../../contexts/editor-scope-context'

// Deploy on one screen (25a–25f): the project's accounts with the workspace's
// default chosen, every setting with its value, and what this deploy changes
// against what is live on that account.

function capability(id: string, label: string): ProviderCapabilities {
  return {
    id,
    label,
    handlerKinds: ['fetch'],
    importSchemes: [],
    bindingKinds: [],
    bindingKindLabels: {},
  }
}
const CLOUDFLARE = capability('cloudflare', 'Cloudflare')
const TEST_PROVIDER = capability('test-provider', 'Test provider')

function account(
  id: string,
  name: string,
  scope: 'shared' | 'project' = 'shared',
  provider = 'cloudflare',
) {
  return {
    id,
    provider,
    name,
    accountSuffix: id.slice(-4),
    scope,
    tokenStatus: 'active' as const,
    tokenExpiresAt: null,
    authKind: 'api-token' as const,
    canDeploy: true,
  }
}

function liveOn(
  accountId: string,
  version: number,
  over: Partial<ItemDeployLive> = {},
): ItemDeployLive {
  return {
    accountId,
    version,
    locked: false,
    deployedAt: new Date(Date.now() - 2 * 3_600_000).toISOString(),
    ...over,
  }
}

const DEFAULTS = { ...cloudflareDefaultDeploymentConfig } as Record<string, unknown>

function settings(config: Record<string, unknown> = DEFAULTS, accountId = 'c-ownb84d') {
  return {
    accountId: accountId === 'c-gone' ? 'c-ownb84d' : accountId,
    config,
    defaults: DEFAULTS,
    previewFilename: 'wrangler.json',
    uiSchema: cloudflareDeploymentConfigUiSchema,
  }
}

const TWO: ItemDeployAccounts = {
  connections: [
    account('c-prod7f2a', 'Acme production'),
    account('c-ownb84d', 'Checkout staging', 'project'),
  ],
  defaultId: 'c-ownb84d',
}

let live: ItemDeployLive[] = []

function renderPage(props: { connectionId?: string; kind?: 'workflow' | 'script' } = {}) {
  return render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      <EditorScopeProvider value={{ org: 'acme', project: 'project-101', workspace: 'sales' }}>
        <DeployPage workflowId="wf-1" version={13} live={live} {...props} />
      </EditorScopeProvider>
    </QueryClientProvider>,
  )
}

beforeEach(() => {
  resetProviderCapabilities()
  live = []
  getProviders.mockReset()
  getProviders.mockResolvedValue({ providers: [CLOUDFLARE] })
  getItemDeployAccounts.mockReset()
  getItemDeploySettings.mockReset()
  getDeployConfigPreview.mockReset()
  // Each account answers its own; with none named, the default's.
  getItemDeploySettings.mockImplementation((_id: string, accountId?: string) =>
    Promise.resolve(settings(DEFAULTS, accountId)),
  )
  getDeployConfigPreview.mockResolvedValue({
    filename: 'wrangler.json',
    content: { workers_dev: true },
  })
  Object.assign(stream, {
    state: 'idle',
    error: null,
    result: null,
    reachedStage: null,
    startedAt: null,
    finishedAt: null,
    failure: null,
    canCancel: false,
    cancelPending: false,
    cancelling: false,
  })
  stream.startDeploy.mockReset()
  stream.retry.mockReset()
  stream.cancelDeploy.mockReset()
  useInstanceStore.setState({ features: [], disabled: [] })
  useOrgStore.setState({
    appReady: true,
    organizations: [{ id: 'org-1', name: 'Acme', slug: 'acme', createdAt: '' }],
    activeOrganizationId: 'org-1',
    activeProjectId: 'p-1',
  })
})

describe('DeployPage account', () => {
  it('starts on the default account and changes to another the project has', async () => {
    getItemDeployAccounts.mockResolvedValue(TWO)
    renderPage()
    const card = await screen.findByRole('region', { name: 'Account' })
    expect(card).toHaveTextContent('Checkout staging')
    expect(card).toHaveTextContent('Default')
    expect(card).toHaveTextContent('Cloudflare account ••••b84d')
    await screen.findByText('Settings')
    expect(getItemDeploySettings).toHaveBeenCalledWith('wf-1', undefined)

    await userEvent.click(within(card).getByRole('button', { name: 'Change' }))
    const other = await screen.findByRole('menuitem', { name: /Acme production/ })
    expect(other).toHaveTextContent('Token valid · ••••7f2a')
    expect(screen.getByRole('menuitem', { name: /Checkout staging/ })).toHaveTextContent('Default')
    await userEvent.click(other)
    expect(getItemDeploySettings).toHaveBeenCalledWith('wf-1', 'c-prod7f2a')
    expect(screen.getByRole('region', { name: 'Account' })).toHaveTextContent('Acme production')
  })

  it('starts on the account a Roll back names, and on the default when it isn’t offered', async () => {
    getItemDeployAccounts.mockResolvedValue(TWO)
    const { unmount } = renderPage({ connectionId: 'c-prod7f2a' })
    await screen.findByText('Settings')
    expect(getItemDeploySettings).toHaveBeenCalledWith('wf-1', 'c-prod7f2a')
    unmount()
    getItemDeploySettings.mockClear()
    renderPage({ connectionId: 'c-gone' })
    await screen.findByText('Settings')
    expect(screen.getByRole('region', { name: 'Account' })).toHaveTextContent('Checkout staging')
  })

  it('waits for a pick when the project has no default', async () => {
    getItemDeployAccounts.mockResolvedValue({ ...TWO, defaultId: null })
    getItemDeploySettings.mockResolvedValue(null)
    renderPage()
    expect(await screen.findByText('Pick an account to see its settings.')).toBeVisible()
    expect(screen.getByRole('button', { name: 'Deploy v13' })).toBeDisabled()
  })

  it('says Deploy stays disabled without an account, and links to the project’s Connections', async () => {
    getItemDeployAccounts.mockResolvedValue({ connections: [], defaultId: null })
    renderPage()
    expect(await screen.findByText('No account connected yet')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Open Connections' })).toHaveAttribute(
      'href',
      '/acme/project-101/connections',
    )
  })

  it('keeps the account card but links nowhere when the instance switches Connections off', async () => {
    useInstanceStore.setState({ disabled: ['connections.ui'] })
    getItemDeployAccounts.mockResolvedValue(TWO)
    const { unmount } = renderPage()
    const card = await screen.findByRole('region', { name: 'Account' })
    await userEvent.click(within(card).getByRole('button', { name: 'Change' }))
    expect(await screen.findByRole('menuitem', { name: /Acme production/ })).toBeVisible()
    expect(screen.queryByText('Manage project connections')).not.toBeInTheDocument()
    unmount()

    getItemDeployAccounts.mockResolvedValue({ connections: [], defaultId: null })
    renderPage()
    expect(await screen.findByText('No account connected yet')).toBeInTheDocument()
    expect(screen.queryByRole('link', { name: 'Open Connections' })).not.toBeInTheDocument()
    expect(screen.queryByText(/Connections page/)).not.toBeInTheDocument()
  })
})

describe('DeployPage provider', () => {
  it('names an account by its provider’s label', async () => {
    getProviders.mockResolvedValue({ providers: [CLOUDFLARE, TEST_PROVIDER] })
    getItemDeployAccounts.mockResolvedValue({
      connections: [account('c-testa1b2', 'Acme', 'shared', 'test-provider')],
      defaultId: 'c-testa1b2',
    })
    getItemDeploySettings.mockResolvedValue(settings(DEFAULTS, 'c-testa1b2'))
    renderPage()
    const card = await screen.findByRole('region', { name: 'Account' })
    expect(await within(card).findByText(/Test provider account ••••a1b2/)).toBeVisible()
  })

  it('names every provider offered when no account is connected', async () => {
    getProviders.mockResolvedValue({ providers: [CLOUDFLARE, TEST_PROVIDER] })
    getItemDeployAccounts.mockResolvedValue({ connections: [], defaultId: null })
    renderPage()
    expect(
      await screen.findByText(/can reach a Cloudflare or Test provider account\./),
    ).toBeVisible()
  })

  it('shows only the setting groups the provider’s schema has', async () => {
    const schedulingOnly: DeploymentConfigUiSchema = {
      groups: cloudflareDeploymentConfigUiSchema.groups.filter((g) => g.title === 'Scheduling'),
    }
    getItemDeployAccounts.mockResolvedValue({
      connections: [account('c-testa1b2', 'Acme', 'shared', 'test-provider')],
      defaultId: 'c-testa1b2',
    })
    getItemDeploySettings.mockResolvedValue({
      ...settings(DEFAULTS, 'c-testa1b2'),
      uiSchema: schedulingOnly,
    })
    renderPage()
    expect(await screen.findByRole('button', { name: /Scheduling/ })).toBeVisible()
    for (const hidden of [/Routing/, /Instance retention/, /Observability/, /Preview & access/]) {
      expect(screen.queryByRole('button', { name: hidden })).toBeNull()
    }
  })

  it('shows the Cloudflare groups for a Cloudflare account', async () => {
    getItemDeployAccounts.mockResolvedValue(TWO)
    renderPage()
    expect(await screen.findByRole('button', { name: /Routing/ })).toBeVisible()
    expect(screen.getByRole('button', { name: /Instance retention/ })).toBeVisible()
  })
})

describe('DeployPage provider fallback', () => {
  it('still says Cloudflare when the provider list can’t be loaded', async () => {
    getProviders.mockRejectedValue(new Error('offline'))
    getItemDeployAccounts.mockResolvedValue(TWO)
    renderPage()
    const card = await screen.findByRole('region', { name: 'Account' })
    expect(await within(card).findByText(/Cloudflare account ••••b84d/)).toBeVisible()
  })
})

describe('DeployPage settings', () => {
  it('shows each group’s values and whether it is the default', async () => {
    getItemDeployAccounts.mockResolvedValue(TWO)
    getItemDeploySettings.mockResolvedValue(
      settings({ ...DEFAULTS, cronTriggers: ['0 */6 * * *'] }),
    )
    renderPage()
    const scheduling = await screen.findByRole('button', { name: /Scheduling/ })
    expect(scheduling).toHaveTextContent('Cron 0 */6 * * *')
    expect(scheduling).toHaveTextContent('Changed')
    expect(screen.getByRole('button', { name: /Preview & access/ })).toHaveTextContent('Default')
    expect(screen.getByText('1 changed from the defaults')).toBeVisible()
  })

  it('opens one group at a time, and an edit updates its line and tag', async () => {
    getItemDeployAccounts.mockResolvedValue(TWO)
    renderPage()
    const scheduling = await screen.findByRole('button', { name: /Scheduling/ })
    expect(screen.getByText('All at their defaults')).toBeVisible()
    await userEvent.click(screen.getByRole('button', { name: /Routing/ }))
    expect(screen.getByText('Route patterns')).toBeVisible()
    await userEvent.click(scheduling)
    expect(screen.queryByText('Route patterns')).not.toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Add to Schedules' }))
    await userEvent.type(screen.getByRole('textbox', { name: 'Schedules 1' }), '0 * * * *')
    expect(scheduling).toHaveTextContent('Cron 0 * * * *')
    expect(scheduling).toHaveTextContent('Changed')
    expect(screen.getByText('1 changed from the defaults')).toBeVisible()

    await userEvent.click(screen.getByRole('button', { name: 'Reset to defaults' }))
    expect(screen.getByText('All at their defaults')).toBeVisible()
    expect(scheduling).toHaveTextContent('Default')
  })

  it('shows when a schedule fires next, what is wrong with one, and takes its params', async () => {
    getItemDeployAccounts.mockResolvedValue(TWO)
    getItemDeploySettings.mockResolvedValue(
      settings({
        ...DEFAULTS,
        cronTriggers: [{ cron: '0 8 * * *', timezone: 'Europe/Amsterdam' }],
      }),
    )
    renderPage()
    const scheduling = await screen.findByRole('button', { name: /Scheduling/ })
    expect(scheduling).toHaveTextContent('Cron 0 8 * * * (Europe/Amsterdam)')
    await userEvent.click(scheduling)
    expect(screen.getByRole('button', { name: 'Timezone: Europe/Amsterdam' })).toBeVisible()
    expect(screen.getByText(/^Next: .*08:00/)).toBeVisible()

    const cron = screen.getByRole('textbox', { name: 'Schedules 1' })
    await userEvent.clear(cron)
    await userEvent.type(cron, '0 8 * * 0')
    expect(screen.getByRole('alert')).toHaveTextContent('1 is Sunday')
    await userEvent.clear(cron)
    await userEvent.type(cron, '0 8 * * MON')
    expect(screen.queryByRole('alert')).toBeNull()

    await userEvent.click(screen.getByRole('button', { name: 'Params' }))
    const params = screen.getByRole('textbox', { name: 'Schedules 1 params' })
    await userEvent.type(params, '{{"shift":')
    expect(screen.getByText('This is not JSON yet.')).toBeVisible()
    await userEvent.type(params, '"day"}')
    expect(screen.getByText('JSON given to each run this schedule starts.')).toBeVisible()
  })

  it('shows each schedule its own params after the one above it is removed', async () => {
    getItemDeployAccounts.mockResolvedValue(TWO)
    getItemDeploySettings.mockResolvedValue(
      settings({
        ...DEFAULTS,
        cronTriggers: [
          { cron: '0 8 * * *', params: { shift: 'day' } },
          { cron: '0 20 * * *', params: { shift: 'night' } },
        ],
      }),
    )
    renderPage()
    await userEvent.click(await screen.findByRole('button', { name: /Scheduling/ }))
    // Typed text, not yet JSON, on the first row.
    await userEvent.type(screen.getByRole('textbox', { name: 'Schedules 1 params' }), 'x')
    await userEvent.click(screen.getByRole('button', { name: 'Remove 0 8 * * *' }))
    expect(screen.getByRole('textbox', { name: 'Schedules 1' })).toHaveValue('0 20 * * *')
    const params = screen.getByRole('textbox', { name: 'Schedules 1 params' })
    expect(JSON.parse((params as HTMLTextAreaElement).value)).toEqual({ shift: 'night' })
  })
})

describe('DeployPage summary', () => {
  it('compares with what is live on the account', async () => {
    getItemDeployAccounts.mockResolvedValue(TWO)
    live = [liveOn('c-ownb84d', 12)]
    let answer!: (value: ReturnType<typeof settings>) => void
    getItemDeploySettings.mockReturnValue(new Promise((resolve) => (answer = resolve)))
    renderPage()
    // Nothing is said about the difference before the settings are in.
    await screen.findByText(/v13 replaces v12/)
    expect(screen.queryByText('Same as what is live')).not.toBeInTheDocument()
    answer(settings())
    expect(await screen.findByText('Same as what is live')).toBeVisible()
    expect(screen.getByText(/v13 replaces v12, deployed/)).toBeVisible()
    // It runs through the API (D-8): the worker's own URL is never shown.
    expect(screen.getByText(/\/api\/run\/wf-1$/)).toBeVisible()
    expect(document.body).not.toHaveTextContent('acme.workers.dev')
    expect(screen.getByText('v12 keeps serving until this one is live.')).toBeVisible()

    await userEvent.click(await screen.findByRole('button', { name: /Preview & access/ }))
    await userEvent.click(screen.getByRole('switch', { name: 'Preview URLs' }))
    expect(screen.getByText('1 change from the live deployment')).toBeVisible()
    expect(screen.getByText('(was on)')).toBeVisible()
  })

  it('says so on a first deploy to the account, and publishes a function', async () => {
    getItemDeployAccounts.mockResolvedValue(TWO)
    renderPage({ kind: 'script' })
    expect(await screen.findByText('First deploy to this account')).toBeVisible()
    expect(screen.getByText('v13, the first deploy to this account')).toBeVisible()
    expect(screen.getByText(/\/api\/run\/wf-1$/)).toBeVisible()
    expect(await screen.findByRole('button', { name: 'Publish v13' })).toBeEnabled()
  })

  it('won’t deploy over a locked version', async () => {
    getItemDeployAccounts.mockResolvedValue(TWO)
    live = [liveOn('c-ownb84d', 12, { locked: true })]
    renderPage()
    expect(await screen.findByText('The version deployed on this account is locked.')).toBeVisible()
    expect(screen.getByRole('button', { name: 'Deploy v13' })).toBeDisabled()
  })

  it('asks for the generated file only once it is opened', async () => {
    getItemDeployAccounts.mockResolvedValue(TWO)
    renderPage()
    const toggle = await screen.findByRole('button', { name: /wrangler\.json/ })
    expect(getDeployConfigPreview).not.toHaveBeenCalled()
    await userEvent.click(toggle)
    expect(await screen.findByText(/"workers_dev": true/)).toBeVisible()
    expect(getDeployConfigPreview).toHaveBeenCalledWith('wf-1', 'c-ownb84d', DEFAULTS)
  })

  it('deploys with the account and the settings as edited', async () => {
    getItemDeployAccounts.mockResolvedValue(TWO)
    renderPage()
    await screen.findByRole('button', { name: /Preview & access/ })
    await userEvent.click(screen.getByRole('button', { name: /Preview & access/ }))
    await userEvent.click(screen.getByRole('switch', { name: 'Preview URLs' }))
    await userEvent.click(screen.getByRole('button', { name: 'Deploy v13' }))
    expect(stream.startDeploy).toHaveBeenCalledWith('c-ownb84d', {
      ...DEFAULTS,
      previewUrls: false,
    })
  })
})

describe('DeployPage roll back', () => {
  it('asks first when an older version replaces the live one, saying variables stay as they are now', async () => {
    getItemDeployAccounts.mockResolvedValue(TWO)
    live = [liveOn('c-ownb84d', 14)]
    renderPage()
    await userEvent.click(await screen.findByRole('button', { name: 'Deploy v13' }))
    const dialog = await screen.findByRole('alertdialog', { name: 'Roll back to v13?' })
    expect(dialog).toHaveTextContent('with the variables as they are now')
    expect(stream.startDeploy).not.toHaveBeenCalled()

    await userEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }))
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument()
    expect(stream.startDeploy).not.toHaveBeenCalled()

    await userEvent.click(screen.getByRole('button', { name: 'Deploy v13' }))
    await userEvent.click(
      within(await screen.findByRole('alertdialog')).getByRole('button', {
        name: 'Roll back to v13',
      }),
    )
    expect(stream.startDeploy).toHaveBeenCalledWith('c-ownb84d', DEFAULTS)
  })

  it('deploys a newer version or a redeploy of the live one without asking', async () => {
    getItemDeployAccounts.mockResolvedValue(TWO)
    live = [liveOn('c-ownb84d', 13)]
    renderPage()
    await userEvent.click(await screen.findByRole('button', { name: 'Deploy v13' }))
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument()
    expect(stream.startDeploy).toHaveBeenCalledWith('c-ownb84d', DEFAULTS)
  })
})

describe('DeployPage progress', () => {
  it('shows three phases while deploying, and keeps the account from changing', async () => {
    getItemDeployAccounts.mockResolvedValue(TWO)
    Object.assign(stream, { state: 'deploying', reachedStage: 'UPLOADING', startedAt: Date.now() })
    renderPage()
    const card = await screen.findByRole('region', { name: 'Deploy progress' })
    expect(card).toHaveTextContent('Deploying v13')
    expect(card).toHaveTextContent('Compiled')
    expect(card).toHaveTextContent('Creating the worker')
    expect(card).toHaveTextContent('Not reached')
    expect(card).toHaveTextContent('You can leave this page — it keeps going.')
    expect(screen.getByRole('button', { name: 'Change' })).toBeDisabled()
  })

  it('shows the run URL and the next places to go once live', async () => {
    getItemDeployAccounts.mockResolvedValue(TWO)
    Object.assign(stream, {
      state: 'success',
      reachedStage: 'COMPLETED',
      startedAt: Date.now() - 38_000,
      finishedAt: Date.now(),
      result: {
        url: 'https://lead-enrichment.acme.workers.dev',
        dashboardUrl: 'https://dash.cloudflare.com/x',
      },
    })
    const { unmount } = renderPage()
    let card = await screen.findByRole('region', { name: 'Deploy progress' })
    expect(card).toHaveTextContent('v13 is live')
    expect(card).toHaveTextContent('Deployed just now · 38s')
    // The API runs it with a key (D-8); the deploy's own URL isn't the way in.
    expect(within(card).getByText(/^https?:\/\/.*\/api\/run\/wf-1$/)).toBeVisible()
    expect(card).toHaveTextContent('POST with an API key that can run it.')
    expect(card).not.toHaveTextContent('workers.dev')
    expect(card).toHaveTextContent('Answers with the run it started.')
    expect(
      within(card).getByRole('link', { name: /View in the Cloudflare dashboard/ }),
    ).toBeVisible()
    expect(within(card).getByRole('link', { name: 'View deployments' })).toBeVisible()
    expect(within(card).getByRole('link', { name: 'Back to the workflow' })).toBeVisible()
    unmount()

    renderPage({ kind: 'script' })
    card = await screen.findByRole('region', { name: 'Deploy progress' })
    expect(within(card).getByText(/^https?:\/\/.*\/api\/run\/wf-1$/)).toBeVisible()
    expect(card).toHaveTextContent('Answers with the function’s own response.')
  })

  it('says it lost the connection, and claims nothing about the outcome', async () => {
    getItemDeployAccounts.mockResolvedValue(TWO)
    live = [liveOn('c-ownb84d', 12)]
    Object.assign(stream, {
      state: 'error',
      failure: 'connection',
      reachedStage: 'GENERATING_CODE',
      error: 'Lost the connection before the deploy finished. It may still be deploying.',
    })
    renderPage()
    const card = await screen.findByRole('region', { name: 'Deploy progress' })
    expect(card).toHaveTextContent('Lost the connection')
    expect(card).toHaveTextContent('It may still be deploying')
    expect(card).not.toHaveTextContent('Nothing changed')
    expect(card).not.toHaveTextContent('untouched')
    // No Retry: a second deploy could run alongside the first.
    expect(within(card).queryByRole('button', { name: 'Retry deploy' })).not.toBeInTheDocument()
    expect(within(card).getByRole('link', { name: 'View deployments' })).toBeVisible()
  })

  it('says where a failure stopped, what the provider said, and only true claims', async () => {
    getItemDeployAccounts.mockResolvedValue(TWO)
    live = [liveOn('c-ownb84d', 12)]
    Object.assign(stream, {
      state: 'error',
      reachedStage: 'UPLOADING',
      error: 'Authentication error [code: 10000]',
    })
    const { unmount } = renderPage()
    let card = await screen.findByRole('region', { name: 'Deploy progress' })
    expect(card).toHaveTextContent('Stopped at: creating the worker')
    expect(card).toHaveTextContent('What Cloudflare said')
    expect(card).toHaveTextContent('Authentication error [code: 10000]')
    // The upload had started: nothing is said about what changed.
    expect(card).not.toHaveTextContent('Nothing changed')
    expect(card).not.toHaveTextContent('untouched')
    await userEvent.click(within(card).getByRole('button', { name: 'Retry deploy' }))
    expect(stream.startDeploy).toHaveBeenCalledWith('c-ownb84d', DEFAULTS)
    await userEvent.click(within(card).getByRole('button', { name: 'Back to settings' }))
    expect(stream.retry).toHaveBeenCalled()
    unmount()

    Object.assign(stream, { reachedStage: 'GENERATING_CODE', error: 'Type error in step 2' })
    renderPage()
    card = await screen.findByRole('region', { name: 'Deploy progress' })
    expect(card).toHaveTextContent('Stopped at: compiling')
    // Our own refusal, before Cloudflare was asked.
    expect(card).toHaveTextContent('What went wrong')
    expect(card).not.toHaveTextContent('What Cloudflare said')
    expect(card).toHaveTextContent('v12 is untouched and still serving.')
    expect(card).toHaveTextContent('Nothing changed on Cloudflare.')
  })

  it('offers Cancel while it prepares, and asks the stream to stop', async () => {
    getItemDeployAccounts.mockResolvedValue(TWO)
    Object.assign(stream, {
      state: 'deploying',
      reachedStage: 'DEPLOYING',
      startedAt: Date.now(),
      canCancel: true,
    })
    renderPage()
    const card = await screen.findByRole('region', { name: 'Deploy progress' })
    expect(card).toHaveTextContent('Compiling')
    expect(within(card).getByRole('button', { name: 'Deploying…' })).toBeDisabled()
    await userEvent.click(within(card).getByRole('button', { name: 'Cancel deploy' }))
    expect(stream.cancelDeploy).toHaveBeenCalledTimes(1)
  })

  it('says it is cancelling, and that nothing reached the provider', async () => {
    getItemDeployAccounts.mockResolvedValue(TWO)
    Object.assign(stream, {
      state: 'deploying',
      reachedStage: 'DEPLOYING',
      startedAt: Date.now(),
      canCancel: true,
      cancelling: true,
    })
    renderPage()
    const card = await screen.findByRole('region', { name: 'Deploy progress' })
    expect(card).toHaveTextContent('Cancelling v13')
    expect(within(card).getByRole('button', { name: 'Cancelling…' })).toBeDisabled()
    expect(card).toHaveTextContent('Nothing has reached Cloudflare.')
  })

  it('claims nothing while the cancel request is still on its way', async () => {
    getItemDeployAccounts.mockResolvedValue(TWO)
    Object.assign(stream, {
      state: 'deploying',
      reachedStage: 'DEPLOYING',
      startedAt: Date.now(),
      canCancel: true,
      cancelPending: true,
    })
    renderPage()
    const card = await screen.findByRole('region', { name: 'Deploy progress' })
    expect(within(card).getByRole('button', { name: 'Cancelling…' })).toBeDisabled()
    // It may yet be refused (the upload started): no title change, no claim.
    expect(card).toHaveTextContent('Deploying v13')
    expect(card).not.toHaveTextContent('Nothing has reached')
  })

  it('offers no Cancel once the upload started', async () => {
    getItemDeployAccounts.mockResolvedValue(TWO)
    Object.assign(stream, {
      state: 'deploying',
      reachedStage: 'UPLOADING',
      startedAt: Date.now(),
      canCancel: true,
    })
    renderPage()
    const card = await screen.findByRole('region', { name: 'Deploy progress' })
    expect(card).toHaveTextContent('Creating the worker')
    expect(within(card).queryByRole('button', { name: 'Cancel deploy' })).not.toBeInTheDocument()
  })

  it('shows a cancelled deploy, where it stopped, and the way to deploy again', async () => {
    getItemDeployAccounts.mockResolvedValue(TWO)
    live = [liveOn('c-ownb84d', 12)]
    Object.assign(stream, {
      state: 'cancelled',
      reachedStage: 'DEPLOYING',
      startedAt: Date.now() - 9_000,
      finishedAt: Date.now(),
    })
    renderPage()
    const card = await screen.findByRole('region', { name: 'Deploy progress' })
    expect(card).toHaveTextContent('Deploy cancelled')
    expect(card).toHaveTextContent('Stopped while compiling')
    expect(card).toHaveTextContent('Cancelled here')
    expect(card).toHaveTextContent('Nothing changed on Cloudflare.')
    expect(card).not.toHaveTextContent('Deploy failed')
    await userEvent.click(within(card).getByRole('button', { name: 'Deploy again' }))
    expect(stream.startDeploy).toHaveBeenCalledWith('c-ownb84d', DEFAULTS)
    await userEvent.click(within(card).getByRole('button', { name: 'Back to settings' }))
    expect(stream.retry).toHaveBeenCalled()
  })

  it('keeps edits through Back to settings, and Retry sends them', async () => {
    getItemDeployAccounts.mockResolvedValue(TWO)
    stream.retry.mockImplementation(() => setStream({ state: 'idle', failure: null }))
    renderPage()
    await userEvent.click(await screen.findByRole('button', { name: /Preview & access/ }))
    await userEvent.click(screen.getByRole('switch', { name: 'Preview URLs' }))
    act(() =>
      setStream({ state: 'error', failure: 'server', reachedStage: 'DEPLOYING', error: 'boom' }),
    )
    const card = screen.getByRole('region', { name: 'Deploy progress' })
    await userEvent.click(within(card).getByRole('button', { name: 'Retry deploy' }))
    expect(stream.startDeploy).toHaveBeenLastCalledWith('c-ownb84d', {
      ...DEFAULTS,
      previewUrls: false,
    })
    await userEvent.click(within(card).getByRole('button', { name: 'Back to settings' }))
    expect(screen.getByRole('button', { name: /Preview & access/ })).toHaveTextContent('Changed')
    expect(screen.getByRole('switch', { name: 'Preview URLs' })).not.toBeChecked()
  })

  it('leaves out list items added but never filled in', async () => {
    getItemDeployAccounts.mockResolvedValue(TWO)
    renderPage()
    await userEvent.click(await screen.findByRole('button', { name: /Routing/ }))
    await userEvent.click(screen.getByRole('button', { name: 'Add to Custom domains' }))
    expect(screen.getByRole('button', { name: /Routing/ })).toHaveTextContent('Default')
    await userEvent.click(screen.getByRole('button', { name: 'Deploy v13' }))
    expect(stream.startDeploy).toHaveBeenCalledWith('c-ownb84d', DEFAULTS)
  })
})
