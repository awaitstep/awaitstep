import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { renderHook } from '@testing-library/react'
import type { ReactNode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { PlaceContext, type Place } from '../place'
import { useProjectId } from '../projects'
import { useWorkspaceId } from '../workspaces'

// A page's hooks take ids from the place the shell resolved: they never look
// a scope up themselves, and never answer for a place the page is not on.

const fetchMock = vi.fn()

beforeEach(() => {
  vi.stubGlobal('fetch', fetchMock)
})

afterEach(() => {
  vi.unstubAllGlobals()
  fetchMock.mockReset()
})

const SALES = {
  found: true,
  org: { org: { slug: 'acme' } },
  project: { project: { id: 'p-1', slug: 'project-101' } },
  workspace: { workspace: { id: 'ws-1', slug: 'sales' } },
} as unknown as Place

function at(place: Place | null) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return function Wrapper({ children }: { children: ReactNode }) {
    return (
      <QueryClientProvider client={client}>
        <PlaceContext.Provider value={place}>{children}</PlaceContext.Provider>
      </QueryClientProvider>
    )
  }
}

describe('ids from the shell’s place', () => {
  it.each([
    ['the project a workspace page is in', SALES, 'acme', 'project-101', 'p-1'],
    ['another project', SALES, 'acme', 'project-202', null],
    ['the same project slug in another org', SALES, 'globex', 'project-101', null],
    ['a place still loading', null, 'acme', 'project-101', null],
  ])('gives the project id for %s without a request', (_what, place, org, project, id) => {
    const { result } = renderHook(() => useProjectId(org, project), { wrapper: at(place) })
    expect(result.current).toBe(id)
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it.each([
    ['the workspace the page is on', 'sales', 'ws-1'],
    ['another workspace of the project', 'support', null],
  ])('gives the workspace id for %s without a request', (_what, workspace, id) => {
    const slugs = { org: 'acme', project: 'project-101', workspace }
    const { result } = renderHook(() => useWorkspaceId(slugs), { wrapper: at(SALES) })
    expect(result.current).toBe(id)
    expect(fetchMock).not.toHaveBeenCalled()
  })
})
