import { useState } from 'react'
import { plural } from '../../lib/plural'
import {
  useInstallNode,
  useMarketplaceFilters,
  useUninstallNode,
  useUpdateNode,
} from '../../data/dashboard/resources'
import { useDebouncedValue } from '../../hooks/use-debounced-value'
import type { OrgNode } from '../../types/dashboard/resources'
import { Banner } from '../ui/banner'
import { ConfirmDialog } from '../ui/confirm-dialog'
import { SearchField } from '../ui/search-field'
import { SearchableSelect } from '../ui/searchable-select'
import { SegmentedFilter, type FilterOption } from '../ui/segmented-filter'
import { LoadedQuery } from '../workspaces/loaded-query'
import { NodeSection } from './node-section'
import { categoryOptions, shownSections, type NodeCategory, type NodeShow } from './node-filter'
import { registryDetail } from './registry-error'
import { cn } from '../../lib/utils'

interface NodesTabProps {
  org: { slug: string; name: string }
  /** Org owners and admins install, update and uninstall; everyone else looks. */
  canManage: boolean
  /** Why someone can't, for the notice. */
  reason?: string
  asDialog?: boolean
}

/**
 * Resources → Nodes (`OrgResources`): the filter bar's own read, then the
 * Installed and Available cards, each section its own paged read.
 */
export function NodesTab({ org, canManage, reason, asDialog }: NodesTabProps) {
  const filters = useMarketplaceFilters(org.slug)
  const install = useInstallNode(org.slug)
  const uninstall = useUninstallNode(org.slug)
  const update = useUpdateNode(org.slug)
  const [show, setShow] = useState<NodeShow>('all')
  const [category, setCategory] = useState<NodeCategory>('All')
  const [search, setSearch] = useState('')
  const term = useDebouncedValue(search.trim(), 250)
  const [confirming, setConfirming] = useState<OrgNode | null>(null)

  const changing = [install, uninstall, update].find((m) => m.isPending)
  // One change at a time: a second one would replace the first's progress.
  // A failure is the mutation's toast (`NODE_TOAST`): the server's reason for
  // a refusal, the general line for a server error.
  const pending = changing?.variables

  function handleInstall(nodeId: string) {
    install.mutate(nodeId)
  }

  function handleUpdate(nodeId: string) {
    update.mutate(nodeId)
  }

  function handleUninstall(node: OrgNode) {
    // In use: say what happens to those workflows first.
    if (node.usage) setConfirming(node)
    else uninstall.mutate(node.id)
  }

  function handleConfirmOpenChange(open: boolean) {
    if (!open) setConfirming(null)
  }

  function handleConfirmUninstall() {
    if (!confirming) return
    uninstall.mutate(confirming.id, { onSuccess: () => setConfirming(null) })
  }

  const actions = canManage
    ? { onInstall: handleInstall, onUninstall: handleUninstall, onUpdate: handleUpdate }
    : {}
  const filter = { category: category === 'All' ? undefined : category, q: term || undefined }
  // A filter that hides everything says which filter; otherwise the section is just empty.
  const filtered = term
    ? `No nodes match “${term}”.`
    : category !== 'All'
      ? `No ${category} nodes.`
      : null
  const sections = shownSections(show)
  const card = {
    org,
    filter,
    filtered,
    asDialog,
    pending,
    disabled: changing !== undefined,
    ...actions,
  }

  return (
    <LoadedQuery query={filters} what="nodes" filters errorDetail={registryDetail}>
      {(bar) => {
        const showOptions: FilterOption<NodeShow>[] = [
          { id: 'all', label: 'All', count: bar.counts.all },
          { id: 'installed', label: 'Installed', count: bar.counts.installed },
          { id: 'available', label: 'Available', count: bar.counts.available },
        ]
        return (
          <>
            {bar.chosenRegistry && (
              <Banner tone="info">
                Nodes come from {bar.chosenRegistry}, a registry chosen for this install.
              </Banner>
            )}
            {!canManage && reason && (
              <div className="max-w-sm">
                <Banner tone="warn">{reason}</Banner>
              </div>
            )}
            <div
              className={cn(
                'flex flex-wrap items-center gap-2.5',
                asDialog && 'sticky top-0 bg-card z-2 flex-nowrap',
              )}
            >
              <SearchField
                label="Search nodes"
                placeholder="Search nodes"
                value={search}
                onChange={setSearch}
                pageSearch
              />
              <div className="shrink-0">
                <SegmentedFilter
                  label="Show"
                  options={showOptions}
                  value={show}
                  onChange={setShow}
                />
              </div>
              <SearchableSelect
                label="Category"
                value={category}
                onChange={setCategory}
                options={categoryOptions(bar)}
                searchPlaceholder="Search categories"
                emptyText="No category matches."
                className="flex-1 shrink-0 sm:flex-none ml-auto"
              />
            </div>
            {sections.installed && (
              <NodeSection
                {...card}
                section="installed"
                title="Installed"
                caption={`${bar.counts.installed} · in every project’s palette`}
                emptyText="No nodes installed yet."
              />
            )}
            {sections.available && (
              <NodeSection
                {...card}
                section="available"
                title="Available from the marketplace"
                caption={`${bar.counts.available} · installing adds it to every project, and workflows pin the version they use`}
                emptyText="Nothing more to install."
              />
            )}
            {confirming && (
              <ConfirmDialog
                open
                onOpenChange={handleConfirmOpenChange}
                title={`Uninstall ${confirming.name}?`}
                description={`Used in ${plural(confirming.usage ?? 0, 'workflow')}. Deployed versions keep running, but the next deploy fails until you reinstall the node or remove it from those workflows.`}
                cancelLabel="Keep installed"
                confirmLabel="Uninstall anyway"
                variant="destructive"
                loading={uninstall.isPending}
                onConfirm={handleConfirmUninstall}
              />
            )}
          </>
        )
      }}
    </LoadedQuery>
  )
}
