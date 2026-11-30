import { describe, expect, it, vi } from 'vitest'
import { createAppEmails, type EmailService } from '../lib/email.js'

const render = vi.fn(async (brand: { appName?: string; appUrl?: string }) => ({
  subject: `Hello from ${brand.appName ?? 'nobody'}`,
  html: '<p>hi</p>',
  text: 'hi',
}))

describe('mail an extension renders', () => {
  it('links the dashboard’s own sign-in page', () => {
    const emails = createAppEmails({
      webUrl: 'https://app.test/',
      service: null,
      log: vi.fn(),
      logLinks: false,
    })
    expect(emails.signInUrl()).toBe('https://app.test/sign-in')
  })

  it('links a workflow’s own page, with its slugs and id encoded', () => {
    const emails = createAppEmails({
      webUrl: 'https://app.test/',
      service: null,
      log: vi.fn(),
      logLinks: false,
    })
    expect(
      emails.workflowUrl({ org: 'acme', project: 'project 101', workspace: 'sales' }, 'wf/1'),
    ).toBe('https://app.test/acme/project%20101/sales/workflows/wf%2F1')
  })

  it('says it was not sent, and renders nothing, without a mail service', async () => {
    render.mockClear()
    const emails = createAppEmails({
      webUrl: 'https://app.test',
      service: null,
      log: vi.fn(),
      logLinks: false,
    })
    expect(await emails.sendRendered('ama@acme.test', render)).toBe(false)
    expect(render).not.toHaveBeenCalled()
  })

  it('hands the render to the mail service, which brands it', async () => {
    const sendRendered = vi.fn(async () => {})
    const service = { sendRendered } as unknown as EmailService
    const emails = createAppEmails({
      webUrl: 'https://app.test',
      service,
      log: vi.fn(),
      logLinks: false,
    })
    expect(await emails.sendRendered('ama@acme.test', render)).toBe(true)
    expect(sendRendered).toHaveBeenCalledWith('ama@acme.test', render)
  })
})
