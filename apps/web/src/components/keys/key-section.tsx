import type { ReactNode } from 'react'
import type { KeyTableQuery } from '../../data/dashboard/api-keys'
import type { ApiKey } from '../../types/dashboard/api-keys'
import { LoadMoreButton } from '../ui/load-more-button'
import { ListCardSkeleton, LoadingRegion } from '../ui/skeletons'
import { WorkspaceLoadError } from '../workspaces/workspace-load-error'
import { KeyTable } from './parts/key-table'

interface KeySectionProps {
  query: KeyTableQuery
  caption: string
  onRevoke?: (key: ApiKey) => void
  revokeLabel?: string
  inherited?: boolean
  empty?: string
  /** Nothing is drawn until there are keys. */
  hideWhenEmpty?: boolean
  /** The card around the table; `active` and `total` are its counts. */
  children: (table: ReactNode, counts: { total: number; active: number }) => ReactNode
}

/** One keys card: its own request, its skeleton and error, and its table with Load more. */
export function KeySection({ query, hideWhenEmpty = false, children, ...table }: KeySectionProps) {
  function handleRetry() {
    void query.refetch()
  }

  function handleMore() {
    void query.fetchNextPage()
  }

  if (query.isError && !query.data) {
    return (
      <WorkspaceLoadError
        what="API keys"
        error={query.error}
        onRetry={handleRetry}
        retrying={query.isFetching}
      />
    )
  }
  if (!query.data) {
    if (hideWhenEmpty) return null
    return (
      <LoadingRegion label="Loading API keys">
        <ListCardSkeleton rows={2} trailing={4} />
      </LoadingRegion>
    )
  }
  if (hideWhenEmpty && query.data.total === 0) return null
  return children(
    <>
      <KeyTable keys={query.data.keys} framed={false} {...table} />
      <div className={query.hasNextPage ? 'pb-4' : undefined}>
        <LoadMoreButton
          hasMore={query.hasNextPage}
          loading={query.isFetchingNextPage}
          onClick={handleMore}
        />
      </div>
    </>,
    query.data,
  )
}
