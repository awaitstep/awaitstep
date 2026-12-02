import { QueryClient, QueryObserver } from '@tanstack/react-query'
import { describe, expect, it, vi } from 'vitest'
import type { RailMarkers } from '@awaitstep/ir'
import { dashKeys } from '../keys'
import { setRailUnread, setRailWhatsNew } from '../rail-cache'

const markers = (client: QueryClient, org = 'acme') =>
  client.getQueryData<RailMarkers>(dashKeys.rail(org))

/** A rail on screen whose reads are answered by hand, in the order they were made. */
function rail(client: QueryClient) {
  const answers: ((markers: RailMarkers) => void)[] = []
  new QueryObserver(client, {
    queryKey: dashKeys.rail('acme'),
    queryFn: () => new Promise<RailMarkers>((resolve) => answers.push(resolve)),
    staleTime: Infinity,
  }).subscribe(() => {})
  return answers
}

describe('setRailUnread', () => {
  it('changes the count alone, leaving the dot as old as it was', async () => {
    const client = new QueryClient()
    client.setQueryData(dashKeys.rail('acme'), { unread: 3, whatsNew: true }, { updatedAt: 5 })
    await setRailUnread(client, 'acme', 2)
    expect(markers(client)).toEqual({ unread: 2, whatsNew: true })
    expect(client.getQueryState(dashKeys.rail('acme'))!.dataUpdatedAt).toBe(5)
  })

  it('is not undone by a rail read that left before', async () => {
    const client = new QueryClient()
    client.setQueryData(dashKeys.rail('acme'), { unread: 3, whatsNew: false })
    const answers = rail(client)
    void client.refetchQueries({ queryKey: dashKeys.rail('acme') })
    await setRailUnread(client, 'acme', 2)
    answers[0]!({ unread: 3, whatsNew: false })
    await Promise.resolve()
    expect(markers(client)!.unread).toBe(2)
  })

  it('leaves a first read to answer both', async () => {
    const client = new QueryClient()
    const answers = rail(client)
    await setRailUnread(client, 'acme', 2)
    answers[0]!({ unread: 2, whatsNew: true })
    await vi.waitFor(() => expect(markers(client)).toEqual({ unread: 2, whatsNew: true }))
  })
})

describe('setRailWhatsNew', () => {
  it('clears the dot in every org', async () => {
    const client = new QueryClient()
    for (const org of ['acme', 'globex'])
      client.setQueryData(dashKeys.rail(org), { unread: 1, whatsNew: true })
    await setRailWhatsNew(client, false)
    expect(markers(client)).toEqual({ unread: 1, whatsNew: false })
    expect(markers(client, 'globex')).toEqual({ unread: 1, whatsNew: false })
  })

  it.each([
    ['a poll', { unread: 1, whatsNew: true }],
    ['the first read', undefined],
  ])('is not undone by %s that left before: it asks again', async (_name, cached) => {
    const client = new QueryClient()
    if (cached) client.setQueryData(dashKeys.rail('acme'), cached)
    const answers = rail(client)
    if (cached) void client.refetchQueries({ queryKey: dashKeys.rail('acme') })
    const done = setRailWhatsNew(client, false)
    answers[0]!({ unread: 1, whatsNew: true })
    await vi.waitFor(() => expect(answers).toHaveLength(2))
    answers[1]!({ unread: 4, whatsNew: false })
    await done
    expect(markers(client)).toEqual({ unread: 4, whatsNew: false })
  })
})
