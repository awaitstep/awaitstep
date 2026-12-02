import { QueryClient, QueryObserver } from '@tanstack/react-query'
import type { ItemHead } from '@awaitstep/ir'
import { describe, expect, it, vi } from 'vitest'
import { dashKeys } from '../../../data/dashboard/keys'
import { itemPageKeys, refreshMovedHead, refreshMovedRuns } from '../item-page-cache'

const HEAD: ItemHead = {
  id: 'wf',
  name: 'Sync',
  description: null,
  kind: 'workflow',
  workspaceId: 'ws',
  currentVersionId: 'v3',
  runCount: 4,
  deployCount: 2,
  live: { versionId: 'v3', version: 3, locked: false },
  deployBlocked: false,
  stamp: 'a',
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 0))

function watch(client: QueryClient, queryKey: readonly unknown[], queryFn: () => Promise<unknown>) {
  return new QueryObserver(client, { queryKey, queryFn, staleTime: Infinity }).subscribe(() => {})
}

describe('refreshMovedHead', () => {
  it('reads the head again, and marks the tabs, only for another stamp', async () => {
    const client = new QueryClient()
    client.setQueryData(itemPageKeys.head('wf'), HEAD)
    client.setQueryData(itemPageKeys.overview('wf'), {})
    const readHead = vi.fn(async () => ({ ...HEAD, stamp: 'b' }))
    const readTab = vi.fn(async () => ({}))
    const stops = [
      watch(client, itemPageKeys.head('wf'), readHead),
      watch(client, itemPageKeys.overview('wf'), readTab),
    ]

    refreshMovedHead(client, 'wf', 'a')
    await settle()
    expect(readHead).not.toHaveBeenCalled()
    expect(client.getQueryState(itemPageKeys.overview('wf'))?.isInvalidated).toBe(false)

    refreshMovedHead(client, 'wf', 'b')
    await settle()
    expect(readHead).toHaveBeenCalledTimes(1)
    expect(readTab).not.toHaveBeenCalled()
    expect(client.getQueryState(itemPageKeys.overview('wf'))?.isInvalidated).toBe(true)
    stops.forEach((stop) => stop())
  })

  it('leaves a head already being read to land', async () => {
    const client = new QueryClient()
    client.setQueryData(itemPageKeys.head('wf'), HEAD)
    const readHead = vi.fn(async () => ({ ...HEAD, stamp: 'b' }))
    const stop = watch(client, itemPageKeys.head('wf'), readHead)
    void client.invalidateQueries({ queryKey: itemPageKeys.head('wf') })
    refreshMovedHead(client, 'wf', 'b')
    await settle()
    expect(readHead).toHaveBeenCalledTimes(1)
    stop()
  })

  it('does nothing while the head has not loaded', () => {
    const client = new QueryClient()
    client.setQueryData(itemPageKeys.overview('wf'), {})
    refreshMovedHead(client, 'wf', 'b')
    expect(client.getQueryState(itemPageKeys.overview('wf'))?.isInvalidated).toBe(false)
  })
})

describe('refreshMovedRuns', () => {
  it('marks every workspace Overview stale, since it shows the same runs', () => {
    const client = new QueryClient()
    const overview = dashKeys.workspaceOverview({ org: 'acme', project: 'core', workspace: 'prod' })
    const members = dashKeys.inOrg('workspaces', 'acme')
    client.setQueryData(overview, {})
    client.setQueryData(members, {})
    refreshMovedRuns(client, 'wf')
    expect(client.getQueryState(overview)?.isInvalidated).toBe(true)
    expect(client.getQueryState(members)?.isInvalidated).toBe(false)
  })

  it('lets a list slower than the poll arrive', async () => {
    const client = new QueryClient()
    const key = [...itemPageKeys.runs('wf'), 'all']
    client.setQueryData(key, 'old')
    let land: (value: string) => void = () => {}
    const read = vi.fn(() => new Promise<string>((resolve) => (land = resolve)))
    const stop = watch(client, key, read)
    refreshMovedRuns(client, 'wf')
    refreshMovedRuns(client, 'wf')
    refreshMovedRuns(client, 'wf')
    land('new')
    await settle()
    expect(read).toHaveBeenCalledTimes(1)
    expect(client.getQueryData(key)).toBe('new')
    stop()
  })
})
