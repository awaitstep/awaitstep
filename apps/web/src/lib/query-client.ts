import {
  MutationCache,
  QueryClient,
  type QueryKey,
  defaultShouldDehydrateQuery,
  isServer,
} from '@tanstack/react-query'
import { mutationToastHandlers } from './action-toast'

export function makeQueryClient() {
  return new QueryClient({
    mutationCache: new MutationCache(mutationToastHandlers),
    defaultOptions: {
      queries: {
        staleTime: 30_000,
        retry: 1,
        refetchOnWindowFocus: false,
        refetchOnMount: true,
        refetchOnReconnect: true,
        refetchIntervalInBackground: false,
      },
      dehydrate: {
        shouldDehydrateQuery: (query) =>
          defaultShouldDehydrateQuery(query) || query.state.status === 'pending',
      },
    },
  })
}

let browserQueryClient: QueryClient | undefined = undefined

export function getQueryClient() {
  if (isServer) {
    return makeQueryClient()
  }
  if (!browserQueryClient) browserQueryClient = makeQueryClient()
  return browserQueryClient
}

/**
 * Reads these again from now on. Invalidating alone lets a first read that is still going stand, with
 * what was true when it began. Not for what a route's loader waits for: that would fail with it.
 */
export async function readNow(client: QueryClient, queryKey: QueryKey): Promise<void> {
  await client.cancelQueries({ queryKey, predicate: ({ state }) => state.data === undefined })
  await client.invalidateQueries({ queryKey })
}
