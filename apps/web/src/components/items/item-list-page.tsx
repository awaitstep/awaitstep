import { useState, type ReactNode } from 'react'
import { Lock } from 'lucide-react'
import { useSetShared, useWorkspaceItems } from '../../data/dashboard/items'
import { itemPagePath, type WorkspaceSlugs } from '../../lib/dashboard-paths'
import { failureLine } from '../../lib/action-toast'
import type { ItemFilter, ItemKind, WorkspaceItem } from '../../types/dashboard/items'
import type { Allowed } from '../../types/dashboard/scope'
import { Banner } from '../ui/banner'
import { ListCard } from '../ui/list-card'
import { LoadMoreButton } from '../ui/load-more-button'
import { SegmentedFilter, type FilterOption } from '../ui/segmented-filter'
import { PageBody, PageIntro } from '../shell/page-intro'
import { TopBarContent } from '../navigation/top-bar-slot'
import { useWorkspaceScope } from '../workspaces/use-workspace-scope'
import { WorkspaceLoadError } from '../workspaces/workspace-load-error'
import { WorkspaceWelcome } from '../workspaces/workspace-welcome'
import { ItemActions } from './item-actions'
import { ItemLinkRow } from './parts/item-link-row'
import { ItemsPageSkeleton } from './parts/items-page-skeleton'
import { SharedWithSection } from './shared-with-section'
import { UnshareDialog, useUnshareAsk } from './unshare-ask'

export interface ItemListRowProps {
  item: WorkspaceItem
  href: string
  projectName: string
  share: Allowed
  onShareChange: (shared: boolean) => void
}

interface ItemListPageProps {
  slugs: WorkspaceSlugs
  kind: ItemKind
  /** "workflows", "functions": the list's noun in its labels and empty lines. */
  noun: string
  /** Under the title: for someone who can build here, and for someone who can't. */
  description: { editor: string; readOnly: string }
  /** What a phone can't do with one. */
  phoneNote: string
  renderRow: (props: ItemListRowProps) => ReactNode
  /** A dialog the page's URL opens, over the list or the welcome. */
  renderDialog?: (state: { readOnly: boolean }) => ReactNode
}

/** A workspace's Workflows or Functions: its own, then what other workspaces share with it. */
export function ItemListPage({
  slugs,
  kind,
  noun,
  description,
  phoneNote,
  renderRow,
  renderDialog,
}: ItemListPageProps) {
  const scope = useWorkspaceScope(slugs)
  const [filter, setFilter] = useState<ItemFilter>('all')
  const items = useWorkspaceItems(slugs, kind, filter)
  const setShared = useSetShared(slugs)
  const ask = useUnshareAsk()

  if (!scope) return null
  const workspace = scope.workspace.workspace
  const projectName = scope.project.project.name
  const can = scope.workspace.viewerCan
  const readOnly = !can.edit.allowed
  const failed = items.isError
  const dialog = renderDialog?.({ readOnly })

  if (items.data?.empty && !failed) {
    return (
      <>
        <PageBody>
          <WorkspaceWelcome
            slugs={slugs}
            kind={kind}
            project={scope.project}
            workspace={scope.workspace}
          />
        </PageBody>
        {dialog}
      </>
    )
  }

  function handleRetry() {
    void items.refetch()
  }

  function handleMore() {
    void items.fetchNextPage()
  }

  function shareHandler(item: WorkspaceItem) {
    return (next: boolean) => {
      if (next) setShared.mutate({ itemId: item.id, shared: true })
      // Off asks first when another workspace calls it, and unshares either way.
      else {
        void ask.ask(slugs, { id: item.id, name: item.name }, () =>
          setShared.mutate({ itemId: item.id, shared: false }),
        )
      }
    }
  }

  const loading = !items.data
  const label = `${noun.charAt(0).toUpperCase()}${noun.slice(1)}`

  let body
  if (failed) {
    body = (
      <WorkspaceLoadError
        what={noun}
        error={items.error}
        onRetry={handleRetry}
        retrying={items.isFetching}
      />
    )
  } else if (!items.data) {
    body = <ItemsPageSkeleton label={`Loading ${noun}`} />
  } else {
    const rows = items.data.items
    const empty =
      items.data.counts.all === 0
        ? `No ${noun} in ${workspace.name} yet.`
        : `No ${noun} match this filter.`
    body = (
      <>
        {readOnly && (
          <Banner tone="info" icon={Lock}>
            Read-only in {workspace.name}. Buttons you can’t use are hidden or greyed out, never
            broken.
          </Banner>
        )}
        <div className="hidden md:block">
          <ListCard label={`${label} in ${workspace.name}`} empty={empty}>
            {rows.map((item) =>
              renderRow({
                item,
                href: itemPagePath(slugs, item, 'overview'),
                projectName,
                share: can.share,
                onShareChange: shareHandler(item),
              }),
            )}
          </ListCard>
        </div>
        <div className="md:hidden">
          <ListCard label={`${label} in ${workspace.name}`} empty={empty}>
            {rows.map((item) => (
              <ItemLinkRow key={item.id} item={item} href={itemPagePath(slugs, item, 'overview')} />
            ))}
          </ListCard>
        </div>
        <LoadMoreButton
          hasMore={items.hasNextPage}
          loading={items.isFetchingNextPage}
          onClick={handleMore}
        />
        {setShared.error && (
          <p role="alert" className="text-xs text-status-error">
            {failureLine(
              setShared.error,
              setShared.variables?.shared ? 'Couldn’t share it.' : 'Couldn’t unshare it.',
            )}
          </p>
        )}
        <p className="text-2xs leading-relaxed text-muted-foreground md:hidden">{phoneNote}</p>
        <SharedWithSection slugs={slugs} workspaceName={workspace.name} />
      </>
    )
  }

  const filterPills =
    items.data && !failed && !loading ? (
      <SegmentedFilter
        label={`Filter ${noun}`}
        options={filterOptions(items.data.counts)}
        value={filter}
        onChange={setFilter}
      />
    ) : null

  return (
    <>
      <TopBarContent>
        <ItemActions slugs={slugs} kind={kind} readOnly={readOnly} loading={loading} />
      </TopBarContent>
      <PageBody>
        <PageIntro
          title={label}
          description={readOnly ? description.readOnly : description.editor}
          aside={filterPills}
        />
        {body}
      </PageBody>
      {dialog}
      {ask.waiting && (
        <UnshareDialog waiting={ask.waiting} onConfirm={ask.confirm} onClose={ask.close} />
      )}
    </>
  )
}

function filterOptions(counts: Record<ItemFilter, number>): FilterOption<ItemFilter>[] {
  return [
    { id: 'all', label: 'All', count: counts.all },
    { id: 'deployed', label: 'Deployed', count: counts.deployed },
    { id: 'draft', label: 'Drafts', count: counts.draft },
    { id: 'failing', label: 'Failing', count: counts.failing, tone: 'danger' },
  ]
}
