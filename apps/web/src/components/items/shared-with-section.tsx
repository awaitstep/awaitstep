import { useSharedWithWorkspace } from '../../data/dashboard/items'
import type { SharedWithCard } from '../../data/dashboard/api/sharing'
import { itemPagePath, type ProjectSlugs, type WorkspaceSlugs } from '../../lib/dashboard-paths'
import { LoadError } from '../ui/load-error'
import { LoadMoreButton } from '../ui/load-more-button'
import { SectionHeader } from '../ui/section-header'
import { SharedItemCard } from './parts/shared-item-card'

interface SharedWithSectionProps {
  slugs: WorkspaceSlugs
  workspaceName: string
}

/** A shared item opens in the workspace that shared it, when the viewer can open that one. */
function sharedItemHref(slugs: ProjectSlugs, item: SharedWithCard): string | null {
  return item.canOpen
    ? itemPagePath({ ...slugs, workspace: item.from.slug }, item, 'overview')
    : null
}

/** "Shared with Sales": what the project's other workspaces share, read-only here. */
export function SharedWithSection({ slugs, workspaceName }: SharedWithSectionProps) {
  const shared = useSharedWithWorkspace(slugs)
  const items = shared.data ?? []

  function handleMore() {
    void shared.fetchNextPage()
  }

  function handleRetry() {
    void shared.refetch()
  }

  if (shared.isError && !shared.data) {
    return (
      <LoadError
        title={`We couldn’t load what’s shared with ${workspaceName}`}
        detail="Your own list is above."
        onRetry={handleRetry}
        retrying={shared.isFetching}
      />
    )
  }
  if (items.length === 0) return null
  return (
    <section className="flex flex-col gap-3.5">
      <SectionHeader
        title={`Shared with ${workspaceName}`}
        caption="Shared by other workspaces. Read-only here; call them with a Call Workflow step."
      />
      <ul className="grid grid-cols-1 gap-3.5 md:grid-cols-2">
        {items.map((item) => (
          <li key={item.id} className="flex min-w-0 [&>*]:min-w-0 [&>*]:flex-1">
            <SharedItemCard item={item} href={sharedItemHref(slugs, item)} />
          </li>
        ))}
      </ul>
      <LoadMoreButton
        hasMore={shared.hasNextPage}
        loading={shared.isFetchingNextPage}
        onClick={handleMore}
      />
    </section>
  )
}
