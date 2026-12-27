import { describe, expect, it, vi } from 'vitest'
import type { EmailService } from '../lib/email.js'
import { createMagicLinkSender, logEmailLinksFromEnv } from '../lib/magic-link-sender.js'

const link = {
  email: 'ama@acme.test',
  url: 'http://localhost:3000/api/auth/magic-link/verify?token=t',
  token: 't',
}

function sender(service: EmailService | null, logLinks: boolean) {
  const logLink = vi.fn()
  return { ...createMagicLinkSender({ service, logLinks, logLink }), logLink }
}

describe('logEmailLinksFromEnv', () => {
  it.each([
    ['1', false, true],
    ['1', true, true],
    ['0', true, false],
    ['0', false, false],
    [undefined, true, true],
    [undefined, false, false],
    ['yes', false, false],
    ['', true, true],
  ])('LOG_EMAIL_LINKS=%s with fallback %s logs links: %s', (value, fallback, expected) => {
    expect(logEmailLinksFromEnv(value, fallback)).toBe(expected)
  })
})

describe('createMagicLinkSender', () => {
  it('prints the link, without an email service, when links are logged (pnpm dev)', async () => {
    const s = sender(null, true)
    await s.send!(link)
    expect(s.logLink).toHaveBeenCalledWith(`Magic link for ${link.email}: ${link.url}`)
    expect(s.notice.level).toBe('warn')
  })

  it('offers no sender when nothing would deliver the link (serve.ts default)', () => {
    const s = sender(null, false)
    expect(s.send).toBeUndefined()
    expect(s.notice.message).toContain('LOG_EMAIL_LINKS=1')
  })

  it.each([true, false])(
    'mails the link, and prints nothing, with a service (logLinks %s)',
    async (logLinks) => {
      const sendMagicLink = vi.fn(async () => undefined)
      const s = sender(
        { sendMagicLink, description: 'Resend' } as unknown as EmailService,
        logLinks,
      )
      const options = { onLate: vi.fn() }
      await s.send!(link, options)
      expect(sendMagicLink).toHaveBeenCalledWith(link, options)
      expect(s.logLink).not.toHaveBeenCalled()
      expect(s.notice).toEqual({ level: 'info', message: 'Email: Resend' })
    },
  )
})
