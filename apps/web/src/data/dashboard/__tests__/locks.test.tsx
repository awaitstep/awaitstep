import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { renderHook } from '@testing-library/react'
import type { ReactNode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useSetLock } from '../locks'
import { PlaceContext, type Place } from '../place'

// The lock switch on the API: it addresses what the page is on by the id the
// shell resolved for the page.

const fetchMock = vi.fn()

beforeEach(() => {
  vi.stubGlobal('fetch', fetchMock)
  fetchMock.mockResolvedValue(
    new Response(JSON.stringify({ lock: null }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    }),
  )
})

afterEach(() => {
  vi.unstubAllGlobals()
  fetchMock.mockReset()
})

function setup(place: unknown) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  function Wrapper({ children }: { children: ReactNode }) {
    return (
      <QueryClientProvider client={client}>
        <PlaceContext.Provider value={place as Place | null}>{children}</PlaceContext.Provider>
      </QueryClientProvider>
    )
  }
  return Wrapper
}

const ORG = { org: { slug: 'acme' } }
const PROJECT = { project: { id: 'p-1', slug: 'project-101' } }

describe('useSetLock on the API', () => {
  it('turns a project’s lock on through PUT /projects/:id/lock', async () => {
    const slugs = { org: 'acme', project: 'project-101' }
    const wrapper = setup({ found: true, org: ORG, project: PROJECT })
    const { result } = renderHook(() => useSetLock({ level: 'project', ...slugs }), { wrapper })
    await result.current.mutateAsync(true)
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit]
    expect(url).toBe('/api/projects/p-1/lock?org=acme')
    expect(init.method).toBe('PUT')
    expect(JSON.parse(init.body as string)).toEqual({ locked: true })
  })

  it('turns a workspace’s lock off through PUT /workspaces/:id/lock', async () => {
    const slugs = { org: 'acme', project: 'project-101', workspace: 'sales' }
    const wrapper = setup({
      found: true,
      org: ORG,
      project: PROJECT,
      workspace: { workspace: { id: 'ws-1', slug: 'sales' } },
    })
    const { result } = renderHook(() => useSetLock({ level: 'workspace', ...slugs }), { wrapper })
    await result.current.mutateAsync(false)
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit]
    expect(url).toBe('/api/workspaces/ws-1/lock')
    expect(JSON.parse(init.body as string)).toEqual({ locked: false })
  })

  it('refuses a project the page is not on rather than using its id', async () => {
    const wrapper = setup({ found: true, org: ORG, project: PROJECT })
    const other = { level: 'project' as const, org: 'acme', project: 'project-202' }
    const { result } = renderHook(() => useSetLock(other), { wrapper })
    await expect(result.current.mutateAsync(true)).rejects.toThrow('The project has not loaded yet')
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('refuses before the scope has loaded rather than guessing an id', async () => {
    const slugs = { org: 'acme', project: 'project-101' }
    const wrapper = setup(null)
    const { result } = renderHook(() => useSetLock({ level: 'project', ...slugs }), { wrapper })
    await expect(result.current.mutateAsync(true)).rejects.toThrow('The project has not loaded yet')
    expect(fetchMock).not.toHaveBeenCalled()
  })
})
