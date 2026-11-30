import { describe, expect, it, vi } from 'vitest'
import { readInstance, readSignInInstance } from '../instance-features'

const { methods } = vi.hoisted(() => ({
  methods: { github: true, google: false, emailLink: true },
}))

// A wrapping build whose extensions package states its instance (Cloud): the
// dashboard never calls GET /api/instance (#252), the sign-in page included.
vi.mock('virtual:awaitstep/extensions', () => ({
  default: [],
  instanceInfo: { features: ['cloud'], disabled: ['playground'], signInMethods: methods },
}))

describe('a package that states its instance', () => {
  it('is taken at its word, with nothing asked', async () => {
    const fetch = vi.fn(async () => new Response('{}'))
    expect((await readInstance(fetch)).features).toEqual(['cloud'])
    expect(fetch).not.toHaveBeenCalled()
  })

  it('gives the sign-in page its stated ways in, without asking the API', async () => {
    const fetch = vi.fn(async () => new Response('{}'))
    const instance = await readSignInInstance(fetch)
    expect(instance.signInMethods).toEqual(methods)
    expect(instance.features).toEqual(['cloud'])
    expect(fetch).not.toHaveBeenCalled()
  })
})
