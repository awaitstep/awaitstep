import { infiniteQueryOptions, type QueryKey } from '@tanstack/react-query'

/** One page of a list, as the API sends it. */
export interface ListPage<Row> {
  data: Row[]
  nextCursor: string | null
}

/** A list read a page at a time, its rows mapped and joined. */
export function pagedList<Row, Item>({
  queryKey,
  fetchPage,
  toItem,
  enabled = true,
}: {
  queryKey: QueryKey
  fetchPage: (cursor?: string) => Promise<ListPage<Row>>
  toItem: (row: Row) => Item
  enabled?: boolean
}) {
  return infiniteQueryOptions({
    queryKey,
    queryFn: ({ pageParam }) => fetchPage(pageParam),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (last) => last.nextCursor ?? undefined,
    enabled,
    select: (data) => data.pages.flatMap((page) => page.data.map(toItem)),
  })
}
