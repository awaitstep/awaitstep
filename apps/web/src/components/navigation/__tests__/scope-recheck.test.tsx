import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { dashKeys } from '../../../data/dashboard/keys'
import { PlaceContext, type Place } from '../../../data/dashboard/place'
import { PlaceRecheck, ScopeRecheck } from '../scope-recheck'

// Permissions are read once, by the shell. Moving between pages of the same
// place must still notice a role or lock that changed meanwhile.

const SALES = { org: 'acme', project: 'project-101', workspace: 'sales' }
const PLACE = {
  found: true,
  org: { org: { slug: 'acme' } },
  project: { project: { slug: 'project-101' } },
  workspace: { workspace: { slug: 'sales' } },
} as unknown as Place
const fetchMock = vi.fn()

beforeEach(() => {
  vi.stubGlobal('fetch', fetchMock)
  fetchMock.mockImplementation(async () => Response.json({ found: false, notFound: {} }))
})

afterEach(() => {
  vi.unstubAllGlobals()
  fetchMock.mockReset()
})

function page(client: QueryClient, path: string) {
  return (
    <QueryClientProvider client={client}>
      <ScopeRecheck key={path} slugs={SALES} />
    </QueryClientProvider>
  )
}

describe('the scope on moving to another page of the same place', () => {
  it.each([
    ['asks again once the answer is stale', 60_000, 1],
    ['asks nothing while the answer is fresh', 1_000, 0],
  ])('%s', async (_what, age, requests) => {
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false, staleTime: 30_000, refetchOnMount: true } },
    })
    const answer = { found: false, notFound: {} }
    client.setQueryData(dashKeys.scopeOf(SALES), answer)
    const view = render(page(client, '/acme/project-101/sales/workflows'))
    // Time passes on the first page.
    client.setQueryData(dashKeys.scopeOf(SALES), answer, { updatedAt: Date.now() - age })
    view.rerender(page(client, '/acme/project-101/sales/runs'))
    await waitFor(() => expect(client.isFetching()).toBe(0))
    expect(fetchMock).toHaveBeenCalledTimes(requests)
  })

  it('asks again when a dialog opens on a page whose answer is stale', async () => {
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false, staleTime: 30_000, refetchOnMount: true } },
    })
    client.setQueryData(dashKeys.scopeOf(SALES), PLACE, { updatedAt: Date.now() - 60_000 })
    render(
      <QueryClientProvider client={client}>
        <PlaceContext.Provider value={PLACE}>
          <PlaceRecheck />
        </PlaceContext.Provider>
      </QueryClientProvider>,
    )
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1))
    expect(String(fetchMock.mock.calls[0]![0])).toBe(
      '/api/scope?org=acme&project=project-101&workspace=sales',
    )
  })
})
