import { describe, expect, it, vi } from 'vitest'
import { readInstance, readSignInInstance } from '../instance-features'

// A wrapping build whose extensions package states its instance, without
// the sign-in methods: those are the API's to say.
vi.mock('virtual:awaitstep/extensions', () => ({
  default: [],
  instanceInfo: { features: ['cloud'], disabled: ['playground'] },
}))

const methods = { github: true, google: false, emailLink: true }

describe('a package that states its instance', () => {
  it('is taken at its word for the instance, with nothing asked', async () => {
    const fetch = vi.fn(async () => new Response('{}'))
    expect((await readInstance(fetch)).features).toEqual(['cloud'])
    expect(fetch).not.toHaveBeenCalled()
  })

  it('still has the sign-in page ask the API for its ways in, once', async () => {
    const fetch = vi.fn(
      async () => new Response(JSON.stringify({ features: [], signInMethods: methods })),
    )
    const instance = await readSignInInstance(fetch)
    expect(instance.signInMethods).toEqual(methods)
    expect(instance.features).toEqual(['cloud'])
    expect(fetch).toHaveBeenCalledTimes(1)
    expect(fetch).toHaveBeenCalledWith('/api/instance')
  })
})
