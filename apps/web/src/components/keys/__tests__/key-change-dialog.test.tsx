import { describe, expect, it, vi } from 'vitest'
import { screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import {
  apiError,
  installFakeApi,
  renderWithDashboardApi,
  type FakeApi,
} from '../../../__tests__/fake-api'
import { toApiKey } from '../../../data/dashboard/api/keys'
import { keyRow } from '../../../__tests__/fixtures/api/keys'
import type { ApiKey } from '../../../types/dashboard/api-keys'
import { KeyChangeDialog } from '../key-change-dialog'

const SLUGS = { org: 'acme', project: 'project-101' }
const DAY_MS = 86_400_000
const NEXT_WEEK = new Date(Date.now() + 7 * DAY_MS).toISOString()
const LAST_WEEK = new Date(Date.now() - 7 * DAY_MS).toISOString()

function renderChange(
  kind: 'edit' | 'regenerate',
  change: Partial<ApiKey> = {},
  api: FakeApi = installFakeApi(),
) {
  const seed = api.data.seed
  const row = seed.keys.find((k) => k.level === 'project' && k.projectScopes.length === 1)!
  const key: ApiKey = {
    ...toApiKey(keyRow(seed, row)),
    permissions: { workflows: ['read'], runs: ['read'] },
    mine: true,
    expiresAt: NEXT_WEEK,
    ...change,
  }
  const onClose = vi.fn()
  renderWithDashboardApi(
    <KeyChangeDialog slugs={SLUGS} change={{ key, kind }} onClose={onClose} />,
    { api },
  )
  return { api, key, onClose, dialog: screen.getByRole('dialog') }
}

describe('Edit a key', () => {
  it('sends only what changed, with the key as it was shown', async () => {
    const { api, key, dialog, onClose } = renderChange('edit')
    const save = within(dialog).getByRole('button', { name: 'Save changes' })
    expect(save).toBeDisabled()
    await userEvent.click(
      within(dialog).getByRole('checkbox', { name: 'Workflows & functions: Run' }),
    )
    await userEvent.click(save)
    await vi.waitFor(() => expect(onClose).toHaveBeenCalled())
    const sent = api.lastRequest('PATCH /api-keys/:id')
    expect(sent.query).toMatchObject(SLUGS)
    expect(sent.body).toEqual({
      permissions: { workflows: ['read', 'run'], runs: ['read'] },
      seen: { permissions: key.permissions, expiresAt: NEXT_WEEK },
    })
  })

  it('stays open with the reason when the key was changed by someone else', async () => {
    const api = installFakeApi()
    api.on('PATCH /api-keys/:id', () => apiError(409, 'This key changed since you opened it.'))
    const { dialog, onClose } = renderChange('edit', {}, api)
    await userEvent.click(within(dialog).getByRole('checkbox', { name: 'Runs: Read' }))
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save changes' }))
    expect(await within(dialog).findByText('This key changed since you opened it.')).toBeVisible()
    expect(onClose).not.toHaveBeenCalled()
  })
})

describe('Editing someone else’s key', () => {
  it('lets permissions be taken away and given back, never added', async () => {
    const { key, dialog } = renderChange('edit', { mine: false, createdByName: 'Tom Okafor' })
    expect(dialog).toHaveTextContent('Only Tom Okafor can add permissions.')
    const read = within(dialog).getByRole('checkbox', { name: 'Runs: Read' })
    await userEvent.click(read)
    expect(read).not.toBeChecked()
    await userEvent.click(read)
    expect(read).toBeChecked()
    expect(
      within(dialog).getByRole('checkbox', { name: /^Workflows & functions: Run/ }),
    ).toBeDisabled()
    expect(within(dialog).queryByRole('button', { name: 'Full access' })).not.toBeInTheDocument()
    expect(key.mine).toBe(false)
  })
})

describe('Regenerate a key', () => {
  it('can’t be closed or changed while the new key is on its way, and then shows it', async () => {
    const api = installFakeApi()
    let answer = () => {}
    const answered = new Promise<void>((resolve) => {
      answer = resolve
    })
    api.on('POST /api-keys/:id/regenerate', async () => {
      await answered
      return { id: 'k', name: 'CI', level: 'project', permissions: {}, key: 'ask_new' }
    })
    const { dialog, onClose } = renderChange('regenerate', {}, api)
    await userEvent.click(within(dialog).getByRole('button', { name: 'Regenerate key' }))
    expect(within(dialog).getByRole('button', { name: 'Cancel' })).toBeDisabled()
    expect(within(dialog).getByRole('combobox', { name: 'Expires' })).toBeDisabled()
    await userEvent.keyboard('{Escape}')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Close' }))
    expect(onClose).not.toHaveBeenCalled()
    answer()
    expect(await within(dialog).findByRole('textbox', { name: 'Your new access key' })).toHaveValue(
      'ask_new',
    )
  })

  it.each([
    [false, 1],
    [true, 0],
  ])('says the key becomes yours only when it isn’t already (mine: %s)', (mine, times) => {
    const { dialog } = renderChange('regenerate', { mine })
    expect(within(dialog).queryAllByText(/^The new key is yours\./)).toHaveLength(times)
  })

  it('keeps the expiry of a working key, shows the new key once and asks before losing it', async () => {
    const { api, key, dialog, onClose } = renderChange('regenerate')
    expect(dialog).toHaveTextContent(`${key.prefix} stops working right away.`)
    await userEvent.click(within(dialog).getByRole('button', { name: 'Regenerate key' }))
    const secret = await within(dialog).findByRole('textbox', { name: 'Your new access key' })
    expect((secret as HTMLInputElement).value).toMatch(/^ask_/)
    expect(api.lastRequest('POST /api-keys/:id/regenerate').body).toEqual({ seen: key.prefix })
    await userEvent.click(within(dialog).getByRole('button', { name: 'Done' }))
    expect(onClose).not.toHaveBeenCalled()
    await userEvent.click(screen.getByRole('button', { name: 'Close anyway' }))
    expect(onClose).toHaveBeenCalled()
  })

  it('gives an expired key a new expiry, 30 days unless another is picked', async () => {
    const { api, dialog } = renderChange('regenerate', { expiresAt: LAST_WEEK })
    expect(dialog).toHaveTextContent('This key expired on')
    expect(dialog).not.toHaveTextContent('stops working right away')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Regenerate key' }))
    await within(dialog).findByRole('textbox', { name: 'Your new access key' })
    const { expiresAt } = api.lastRequest('POST /api-keys/:id/regenerate').body as {
      expiresAt: string
    }
    const days = (new Date(expiresAt).getTime() - Date.now()) / DAY_MS
    expect(Math.round(days)).toBe(30)
  })
})
