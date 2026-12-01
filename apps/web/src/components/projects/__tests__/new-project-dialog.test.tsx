import { describe, expect, it, vi } from 'vitest'
import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { apiError, installFakeApi, renderWithDashboardApi } from '../../../__tests__/fake-api'
import { NewProjectDialog } from '../new-project-dialog'

vi.mock('../../navigation/router-shell-link', () => ({ useGoTo: () => vi.fn() }))

const ORG = { slug: 'acme', name: 'Acme Inc' }

function renderDialog() {
  const api = installFakeApi()
  renderWithDashboardApi(<NewProjectDialog open onOpenChange={vi.fn()} org={ORG} />, { api })
  const dialog = screen.getByRole('dialog', { name: 'Create a project' })
  return { api, dialog, name: within(dialog).getByRole('textbox', { name: /Project name/ }) }
}

describe('Create a project: the URL it shows', () => {
  it('is on the host the app is open on, with a gap until a name is typed', () => {
    const { dialog } = renderDialog()
    expect(window.location.host).not.toBe('')
    expect(dialog).toHaveTextContent(`URL: ${window.location.host}/acme/…`)
    expect(dialog).not.toHaveTextContent('awaitstep.dev')
  })

  it.each([
    ['a free name', 'Billing Ops', 'billing-ops'],
    ['a name another project holds', 'Project 101', 'project-101-2'],
    ['the name of a page the org owns', 'Settings', 'settings-2'],
    ['a name with no letters', '!!!', 'project'],
  ])('shows the address the project gets for %s', async (_label, typed, slug) => {
    const user = userEvent.setup()
    const { dialog, name } = renderDialog()
    await user.type(name, typed)
    await waitFor(() =>
      expect(dialog).toHaveTextContent(`URL: ${window.location.host}/acme/${slug}`),
    )
  })

  it('creates the project with the slug it showed', async () => {
    const user = userEvent.setup()
    const sent: unknown[] = []
    const { api, dialog, name } = renderDialog()
    api.on('POST /projects', (req) => {
      sent.push(req.body)
      return apiError(503, 'Unavailable')
    })
    await user.type(name, 'Project 101')
    await waitFor(() => expect(dialog).toHaveTextContent('/acme/project-101-2'))
    await user.click(within(dialog).getByRole('button', { name: 'Create project' }))
    await waitFor(() => expect(sent).toEqual([expect.objectContaining({ slug: 'project-101-2' })]))
  })
})
