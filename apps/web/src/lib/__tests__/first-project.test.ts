import { describe, expect, it, vi } from 'vitest'
import { nameFirstProject } from '../../components/onboarding/first-project'

const first = { id: 'p-1', org: 'acme', project: 'my-project' }

/** A server with the project at `slug`; its own address counts as taken, as on the real one. */
function server(slug: string) {
  return {
    getProjectAddress: vi.fn(async () => ({ slug })),
    getProjectSlug: vi.fn(async (_: string, name: string) => {
      const wanted = name.toLowerCase()
      return { slug: wanted === slug ? `${wanted}-2` : wanted }
    }),
    updateProject: vi.fn(async (_: string, __: string, body: { slug?: string }) => ({
      slug: body.slug,
    })),
  }
}

describe('naming the first project', () => {
  it.each([
    ['a first try', 'my-project', false, 0],
    ['a try after one that was saved without an answer', 'store', true, 1],
    ['a try after one that was refused', 'my-project', true, 1],
  ])('gives it the address of its name on %s', async (_, slug, again, asked) => {
    const api = server(slug)
    expect(await nameFirstProject(api as never, first, 'Store', again)).toBe('store')
    expect(api.updateProject).toHaveBeenCalledWith('acme', 'p-1', { name: 'Store', slug: 'store' })
    expect(api.getProjectAddress).toHaveBeenCalledTimes(asked)
  })
})
