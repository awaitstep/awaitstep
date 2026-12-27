import { afterEach, describe, expect, it, vi } from 'vitest'
import { createResendTransport } from '../lib/email-transport.js'
import { createAppEmails, createEmailService } from '../lib/email.js'

afterEach(() => vi.unstubAllGlobals())

const transport = () => createResendTransport({ apiKey: 'made-up' })

function resendAnswers(status: number, message: string) {
  const body = { statusCode: status, name: 'validation_error', message }
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => Response.json(body, { status })),
  )
}

describe('an email Resend refuses', () => {
  it('is not reported as sent', async () => {
    resendAnswers(403, 'The acme.test domain is not verified')
    const mail = { subject: 's', html: '<p>x</p>', text: 'x' }
    await expect(transport().send('kofi@acme.test', mail)).rejects.toThrow('not verified')
  })

  it('is logged for an invite, whose request still succeeds', async () => {
    resendAnswers(403, 'The acme.test domain is not verified')
    const log = vi.fn()
    const service = createEmailService({ transport: transport() })
    const emails = createAppEmails({ webUrl: 'https://app.test', service, logLinks: false, log })
    await emails.sendInvitation({
      to: 'kofi@acme.test',
      url: 'https://app.test/invite/1',
      orgName: 'Acme',
      inviterName: 'Ama',
      role: 'member',
      place: 'Acme',
      expiresAt: '2030-01-01T00:00:00.000Z',
    })
    expect(log).toHaveBeenCalledWith(expect.stringMatching(/kofi@acme\.test.*not verified/))
  })
})
