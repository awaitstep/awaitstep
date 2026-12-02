import { describe, expect, it } from 'vitest'
import { dashKeys } from '../keys'

const startsWith = (key: readonly unknown[], prefix: readonly unknown[]) =>
  prefix.every((part, i) => key[i] === part)

describe('account query keys', () => {
  it.each([
    ['sign-in methods', dashKeys.signInMethods()],
    ['second step', dashKeys.secondStep()],
    ['sessions', dashKeys.sessions()],
  ])('keeps %s apart from the profile, so one change refetches one', (_, key) => {
    expect(startsWith(key, dashKeys.account())).toBe(false)
    expect(startsWith(dashKeys.account(), key)).toBe(false)
  })
})
