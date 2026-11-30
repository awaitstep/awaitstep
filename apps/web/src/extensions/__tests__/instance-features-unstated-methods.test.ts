import { describe, expect, it, vi } from 'vitest'
import { NO_SIGN_IN_METHODS, readSignInInstance } from '../instance-features'

// A plain-JS package that states its instance but leaves out signInMethods
// (the type requires them; JS skips the check). The dashboard still never
// calls GET /api/instance (#252): the page offers no way in instead.
vi.mock('virtual:awaitstep/extensions', () => ({
  default: [],
  instanceInfo: { features: ['cloud'], disabled: [] },
}))

describe('a package that states its instance without sign-in methods', () => {
  it('never asks the API, and offers no way in', async () => {
    const fetch = vi.fn(async () =>
      Response.json({
        features: [],
        signInMethods: { github: true, google: true, emailLink: true },
      }),
    )
    const instance = await readSignInInstance(fetch)
    expect(instance.signInMethods).toEqual(NO_SIGN_IN_METHODS)
    expect(instance.features).toEqual(['cloud'])
    expect(fetch).not.toHaveBeenCalled()
  })
})
