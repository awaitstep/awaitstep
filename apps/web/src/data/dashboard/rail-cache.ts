import type { QueryClient } from '@tanstack/react-query'
import type { RailMarkers } from '@awaitstep/ir'
import { dashKeys, isRailKey } from './keys'

// What an open panel tells the rail, so the rail need not ask. A rail read
// already on its way left before the change and would undo it, so it is
// cancelled first.

/** The Inbox's list came with the count. The dot it does not know keeps its age. */
export async function setRailUnread(client: QueryClient, org: string, unread: number) {
  const queryKey = dashKeys.rail(org)
  const state = client.getQueryState<RailMarkers>(queryKey)
  // Its first read is still to answer: both markers come with it.
  if (!state?.data) return
  await client.cancelQueries({ queryKey })
  client.setQueryData<RailMarkers>(queryKey, (markers) => markers && { ...markers, unread }, {
    updatedAt: state.dataUpdatedAt,
  })
}

/** What's new was read: the person's dot, so every org's rail. */
export async function setRailWhatsNew(client: QueryClient, whatsNew: boolean) {
  const rails = client.getQueryCache().findAll({ predicate: (q) => isRailKey(q.queryKey) })
  const inFlight = rails.filter((query) => query.state.fetchStatus !== 'idle')
  await Promise.all(inFlight.map(({ queryKey }) => client.cancelQueries({ queryKey })))
  for (const { queryKey } of rails)
    client.setQueryData<RailMarkers>(queryKey, (markers) => markers && { ...markers, whatsNew })
  // The unread count each was bringing is still wanted.
  await Promise.all(
    inFlight.map(({ queryKey }) => client.refetchQueries({ queryKey, type: 'active' })),
  )
}
