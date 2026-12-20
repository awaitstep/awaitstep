import type { ReactNode } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { screen } from '@testing-library/react'
import { parseDeploySearch } from '../../../lib/workflows/deploy-search'
import type * as ApiClient from '../../../lib/api-client'
import { DeployBody } from '../deploy-body'
import { BASE, VIEWER, renderWithPages } from './fixtures/workspace-pages'

const calls = vi.hoisted(() => ({ getItemDeploy: vi.fn() }))

vi.mock('../../../lib/api-client', async (actual) => ({
  ...(await actual<typeof ApiClient>()),
  api: calls,
}))
vi.mock('../../deploy/deploy-page', () => ({
  DeployPage: ({ versionId }: { versionId?: string }) => (
    <p>deploy form for {versionId ?? 'current'}</p>
  ),
}))
vi.mock('../../navigation/router-shell-link', () => ({
  RouterShellLink: ({ href, children }: { href: string; children: ReactNode }) => (
    <a href={href}>{children}</a>
  ),
}))

function goingOut(
  version: { id: string; number: number; latest?: boolean; draft?: boolean } | null,
): void {
  calls.getItemDeploy.mockResolvedValue({
    name: 'Lead enrichment',
    kind: 'workflow',
    version: version && { latest: true, locked: false, draft: false, ...version },
    live: [],
  })
}

beforeEach(() => {
  vi.clearAllMocks()
})

describe('DeployBody', () => {
  it('names the version a link asks for, however far back it is, and hands it to the form', async () => {
    goingOut({ id: 'v-old', number: 4, latest: false })
    renderWithPages(<DeployBody workflowId="wf_1" versionId="v-old" />, {})
    expect(await screen.findByText('v4 · not the latest')).toBeVisible()
    expect(screen.getByText('deploy form for v-old')).toBeVisible()
    expect(calls.getItemDeploy).toHaveBeenCalledWith('wf_1', 'v-old')
  })

  it('says a version that isn’t this workflow’s isn’t, and shows no form', async () => {
    goingOut(null)
    renderWithPages(<DeployBody workflowId="wf_1" versionId="v-other" />, {})
    expect(await screen.findByRole('link', { name: 'Deploy the latest instead' })).toHaveAttribute(
      'href',
      `${BASE}/deploy`,
    )
    expect(screen.getByRole('alert')).toHaveTextContent(
      'That version isn’t one of this workflow’s.',
    )
    expect(screen.queryByText(/deploy form/)).not.toBeInTheDocument()
  })

  it('tells a Viewer they can’t deploy, instead of showing the form', () => {
    renderWithPages(<DeployBody workflowId="wf_1" versionId="v-old" />, {}, VIEWER)
    expect(screen.getByRole('alert')).toHaveTextContent(
      'Building, deploying and sharing need an Editor',
    )
    expect(screen.queryByText(/deploy form/)).not.toBeInTheDocument()
    expect(calls.getItemDeploy).not.toHaveBeenCalled()
  })

  it('deploys the current version without waiting for its number, when the link names none', () => {
    calls.getItemDeploy.mockReturnValue(new Promise(() => {}))
    renderWithPages(<DeployBody workflowId="wf_1" versionId={undefined} />, {})
    expect(screen.getByText('deploy form for current')).toBeVisible()
    expect(calls.getItemDeploy).toHaveBeenCalledWith('wf_1', undefined)
  })

  it('heads the page with the version going out: a draft until it is live somewhere', async () => {
    goingOut({ id: 'v-13', number: 13, draft: true })
    const { unmount } = renderWithPages(<DeployBody workflowId="wf_1" versionId={undefined} />, {})
    expect(screen.getByRole('heading', { name: 'Deploy' })).toBeVisible()
    expect(await screen.findByText('v13 · draft')).toBeVisible()
    unmount()
    goingOut({ id: 'v-13', number: 13 })
    renderWithPages(<DeployBody workflowId="wf_1" versionId={undefined} />, {})
    expect(await screen.findByText('v13')).toBeVisible()
  })
})

describe('parseDeploySearch', () => {
  it('keeps a version id, and drops anything else', () => {
    expect(parseDeploySearch({ version: 'v1' })).toEqual({ version: 'v1' })
    expect(parseDeploySearch({ version: '' })).toEqual({ version: undefined })
    expect(parseDeploySearch({ version: 3 })).toEqual({ version: undefined })
    expect(parseDeploySearch({})).toEqual({ version: undefined })
  })
})
