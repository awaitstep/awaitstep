import { describe, expect, it } from 'vitest'
import { renderOwnerInviteEmail } from '../index.js'

const noTokens = (html: string) => expect(html).not.toMatch(/__[A-Z_]+__/)

describe('owner invite', () => {
  it('names the inviter, the address to sign in with and the expiry, and escapes them', async () => {
    const { html, text, subject } = await renderOwnerInviteEmail({
      url: 'https://flows.example.com/sign-in',
      inviterName: 'Ama <b>Mensah</b>',
      to: 'boss@other.io',
      // This year, so the date is written without one.
      expiresAt: `${new Date().getUTCFullYear()}-12-06T10:00:00.000Z`,
      appUrl: 'https://flows.example.com',
    })
    expect(subject).toBe('Ama <b>Mensah</b> invited you to own AwaitStep')
    expect(html).not.toContain('<b>Mensah</b>')
    expect(html).toContain('href="https://flows.example.com/sign-in"')
    expect(text).toContain('Sign in as boss@other.io to become an instance owner.')
    expect(text).toContain('Expires 6 Dec. Not expecting this? Ignore this email.')
    noTokens(html)
  })
})
