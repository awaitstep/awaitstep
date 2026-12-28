import type { ReactNode } from 'react'
import type { KeyTableQuery } from '../../data/dashboard/api-keys'
import type { ApiKey } from '../../types/dashboard/api-keys'
import { PagedSection } from '../workspaces/paged-section'
import type { KeyChange } from './parts/key-row-actions'
import { KeyTable } from './parts/key-table'

interface KeySectionProps {
  query: KeyTableQuery
  caption: string
  onChange?: (change: KeyChange) => void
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
  return (
    <PagedSection
      query={query}
      what="access keys"
      skeleton={{ rows: 2, trailing: 4 }}
      quiet={hideWhenEmpty}
    >
      {(data, more) =>
        hideWhenEmpty && data.total === 0
          ? null
          : children(
              <>
                <KeyTable keys={data.keys} framed={false} {...table} />
                {more}
              </>,
              data,
            )
      }
    </PagedSection>
  )
}
