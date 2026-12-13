import { describe, expect, it } from 'vitest'
import { authSecretFrom } from '../lib/auth-secret.js'

describe('authSecretFrom', () => {
  it.each([undefined, '', '   ', '\n'])('treats %j as unset', (value) => {
    expect(authSecretFrom(value)).toBeUndefined()
  })

  it('keeps a real secret exactly as written', () => {
    expect(authSecretFrom('abc123')).toBe('abc123')
  })
})
