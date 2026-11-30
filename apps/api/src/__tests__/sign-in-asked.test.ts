import { describe, expect, it, vi } from 'vitest'
import { drizzleAdapter } from 'better-auth/adapters/drizzle'
import { createAuth, signInAsked } from '../auth/config.js'
import { createEmailService } from '../lib/email.js'
import type { MagicLinkMail } from '../types.js'
import { createSqliteApp } from './sqlite-app.js'

const sendMail = vi.hoisted(() => vi.fn())
vi.mock('resend', () => ({
  Resend: class {
    emails = { send: sendMail }
  },
}))

const CHROME_MAC =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36'
const now = new Date('2026-10-31T18:02:00.000Z')

describe('where and when a sign-in link was asked for', () => {
  it('names the browser and system of the request, and the time', () => {
    const request = new Request('https://api.test/x', { headers: { 'user-agent': CHROME_MAC } })
    expect(signInAsked(request, now)).toEqual({
      device: 'Chrome on macOS',
      requestedAt: '2026-10-31T18:02:00.000Z',
    })
  })

  it.each([
    ['no request', undefined],
    ['no user agent', new Request('https://api.test/x')],
    ['one it cannot read', new Request('https://api.test/x', { headers: { 'user-agent': 'x' } })],
  ])('leaves the device out with %s', (_name, request) => {
    expect(signInAsked(request, now)).toEqual({ requestedAt: '2026-10-31T18:02:00.000Z' })
  })
})

describe('the sign-in mail', () => {
  it('carries the device and time from the request to the mail sent', async () => {
    const h = createSqliteApp()
    const service = createEmailService({ apiKey: 'k' })
    const mailed: MagicLinkMail[] = []
    const auth = createAuth({
      baseURL: 'http://localhost:8080',
      secret: 'x'.repeat(40),
      database: drizzleAdapter(h.db, { provider: 'sqlite', schema: h.schema }),
      rateLimit: false,
      sendMagicLink: async (data) => {
        mailed.push(data)
        await service.sendMagicLink(data)
      },
    })
    await auth.handler(
      new Request('http://localhost:8080/api/auth/sign-in/magic-link', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'user-agent': CHROME_MAC },
        body: JSON.stringify({ email: 'ama@acme.test' }),
      }),
    )
    await vi.waitFor(() => expect(sendMail).toHaveBeenCalledTimes(1))
    expect(mailed[0]).toMatchObject({ device: 'Chrome on macOS' })
    expect(Number.isNaN(Date.parse(mailed[0]!.requestedAt!))).toBe(false)
    const { text } = sendMail.mock.calls[0]![0] as { text: string }
    expect(text).toContain('Requested from Chrome on macOS')
    expect(text).toMatch(/^When .+UTC$/m)
  })
})
