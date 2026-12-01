import type { ReactNode } from 'react'
import { LoadMoreButton } from '../../ui/load-more-button'
import { ListCardSkeleton, LoadingRegion } from '../../ui/skeletons'
import { WorkspaceLoadError } from '../workspace-load-error'

export interface PagedQuery<Data> {
  data: Data | undefined
  error: Error | null
  isError: boolean
  isFetching: boolean
  hasNextPage: boolean
  isFetchingNextPage: boolean
  refetch: () => unknown
  fetchNextPage: () => unknown
}

interface PagedSectionProps<Data> {
  query: PagedQuery<Data>
  /** "members": named by the load error and the skeleton. */
  what: string
  skeleton?: { rows: number; trailing: number }
  /** Nothing is drawn while it loads: a section that may not be there. */
  quiet?: boolean
  /** The section around its rows; `more` is the Load more button, when there is more. */
  children: (data: Data, more: ReactNode) => ReactNode
}

/** One section of a page: its own request, skeleton, error and Load more. */
export function PagedSection<Data>({
  query,
  what,
  skeleton = { rows: 2, trailing: 2 },
  quiet = false,
  children,
}: PagedSectionProps<Data>) {
  function handleRetry() {
    void query.refetch()
  }

  function handleMore() {
    void query.fetchNextPage()
  }

  if (query.data === undefined && query.isError) {
    return (
      <WorkspaceLoadError
        what={what}
        error={query.error}
        onRetry={handleRetry}
        retrying={query.isFetching}
      />
    )
  }
  if (query.data === undefined) {
    if (quiet) return null
    return (
      <LoadingRegion label={`Loading ${what}`}>
        <ListCardSkeleton rows={skeleton.rows} trailing={skeleton.trailing} />
      </LoadingRegion>
    )
  }
  return children(
    query.data,
    query.hasNextPage && (
      <div className="pb-4">
        <LoadMoreButton hasMore loading={query.isFetchingNextPage} onClick={handleMore} />
      </div>
    ),
  )
}
