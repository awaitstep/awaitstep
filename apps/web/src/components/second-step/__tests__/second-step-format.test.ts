import { describe, expect, it } from 'vitest'
import {
  cleanCode,
  isAnotherPerson,
  looksLikeCode,
  manualKey,
  passkeyName,
  passkeyProblem,
  recoveryCodesText,
} from '../second-step-format'

describe('manualKey', () => {
  it.each([
    [
      'otpauth://totp/AwaitStep:a%40b.test?secret=K5ZT4QRX7WBN2LPD&issuer=AwaitStep',
      'K5ZT 4QRX 7WBN 2LPD',
    ],
    ['otpauth://totp/AwaitStep:a%40b.test?secret=ABCDE', 'ABCD E'],
    ['otpauth://totp/AwaitStep:a%40b.test?issuer=AwaitStep', ''],
    ['not a link', ''],
  ])('reads the key out of %s', (uri, key) => {
    expect(manualKey(uri)).toBe(key)
  })
})

describe('typed codes', () => {
  it('drops the spaces an app shows between digits', () => {
    expect(cleanCode(' 492 713 ')).toBe('492713')
  })

  it.each([
    ['492713', true],
    ['492 713', true],
    ['ab3de-fg7hi', true],
    ['ab3defg7hi', true],
    ['49271', false],
    ['4927134', false],
    ['', false],
    ['ab3de-fg7h', false],
  ])('%s could be a code: %s', (value, expected) => {
    expect(looksLikeCode(value)).toBe(expected)
  })
})

describe('recoveryCodesText', () => {
  it('lists one code per line under a heading', () => {
    expect(recoveryCodesText(['aaaaa-bbbbb', 'ccccc-ddddd'])).toBe(
      'AwaitStep recovery codes\nEach code works once.\n\naaaaa-bbbbb\nccccc-ddddd\n',
    )
  })
})

describe('passkeyName', () => {
  it('names the browser and system', () => {
    const chrome =
      'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36'
    expect(passkeyName(chrome)).toBe('Chrome on macOS')
  })

  it('falls back to a plain name', () => {
    expect(passkeyName('')).toBe('Passkey')
  })
})

describe('passkeyProblem', () => {
  it.each(['ERROR_CEREMONY_ABORTED', 'AUTH_CANCELLED', 'ERROR_PASSTHROUGH_SEE_CAUSE_PROPERTY'])(
    'says nothing when the prompt was closed (%s)',
    (code) => {
      expect(passkeyProblem({ code, message: 'The operation either timed out…' }, 'x')).toBeNull()
    },
  )

  it('says nothing when there was no error', () => {
    expect(passkeyProblem(null, 'x')).toBeNull()
  })

  it('names a device that already has one', () => {
    expect(passkeyProblem({ code: 'ERROR_AUTHENTICATOR_PREVIOUSLY_REGISTERED' }, 'x')).toBe(
      'This device already has a passkey for your account.',
    )
  })

  it('asks for a fresh sign-in when the session is old', () => {
    expect(
      passkeyProblem({ code: 'SESSION_NOT_FRESH', message: 'Session is not fresh' }, 'x'),
    ).toBe('Sign in again to add a passkey: it needs a sign-in from today.')
  })

  it('keeps the browser’s wording off the page', () => {
    expect(
      passkeyProblem(
        { code: 'ERROR_INVALID_DOMAIN', message: 'localhost is an invalid domain' },
        'Couldn’t add the passkey',
      ),
    ).toBe('Couldn’t add the passkey')
  })

  it('passes on the server’s reason', () => {
    expect(
      passkeyProblem({ code: 'FORBIDDEN', message: 'Confirm it’s you first', status: 403 }, 'x'),
    ).toBe('Confirm it’s you first')
  })
})

describe('isAnotherPerson', () => {
  it.each([
    ['u1', 'u1', false],
    ['u1', 'u2', true],
    // Security review: not knowing who answered used to count as the same person.
    ['u1', undefined, true],
    [null, 'u2', true],
  ])('signed in as %s, answered as %s: %s', (signedInAs, answeredAs, expected) => {
    expect(isAnotherPerson(signedInAs, answeredAs)).toBe(expected)
  })
})
