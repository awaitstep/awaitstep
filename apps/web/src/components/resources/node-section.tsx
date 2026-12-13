import { useMarketplaceNodes } from '../../data/dashboard/resources'
import type { OrgNode } from '../../types/dashboard/resources'
import { cn } from '../../lib/utils'
import { PagedSection } from '../workspaces/paged-section'
import { CatalogNodeCard } from './parts/catalog-node-card'

interface NodeSectionProps {
  org: { slug: string; name: string }
  section: 'installed' | 'available'
  filter: { category?: string; q?: string }
  title: string
  caption: string
  emptyText: string
  /** What to say instead when a filter hides everything. */
  filtered: string | null
  asDialog?: boolean
  /** The node a change is under way for. */
  pending?: string
  disabled: boolean
  onInstall?: (nodeId: string) => void
  onUninstall?: (node: OrgNode) => void
  onUpdate?: (nodeId: string) => void
}

/** Installed or Available on Resources › Nodes: its own read, a page at a time. */
export function NodeSection({
  org,
  section,
  filter,
  title,
  caption,
  emptyText,
  filtered,
  asDialog,
  pending,
  disabled,
  onInstall,
  onUninstall,
  onUpdate,
}: NodeSectionProps) {
  const query = useMarketplaceNodes(org.slug, section, filter)
  const headingId = `${section}-nodes`

  return (
    <section aria-labelledby={headingId} className="flex flex-col gap-3.5">
      <div className="flex flex-wrap items-baseline gap-2.5">
        <h2 id={headingId} className="text-sm font-semibold">
          {title}
        </h2>
        <span className="text-xs text-muted-foreground">{caption}</span>
      </div>
      <PagedSection query={query} what="nodes">
        {(nodes, more) =>
          nodes.length === 0 ? (
            <p className="text-sm text-muted-foreground">{filtered ?? emptyText}</p>
          ) : (
            <>
              <NodeGrid
                nodes={nodes}
                orgName={org.name}
                asDialog={asDialog}
                pending={pending}
                disabled={disabled}
                onInstall={onInstall}
                onUninstall={onUninstall}
                onUpdate={onUpdate}
              />
              {more}
            </>
          )
        }
      </PagedSection>
    </section>
  )
}

function NodeGrid({
  nodes,
  orgName,
  asDialog,
  pending,
  disabled,
  onInstall,
  onUninstall,
  onUpdate,
}: Pick<
  NodeSectionProps,
  'asDialog' | 'pending' | 'disabled' | 'onInstall' | 'onUninstall' | 'onUpdate'
> & { nodes: OrgNode[]; orgName: string }) {
  function handleUninstall(nodeId: string) {
    const node = nodes.find((n) => n.id === nodeId)
    if (node) onUninstall?.(node)
  }

  return (
    <div
      className={cn(
        'grid gap-3.5 sm:grid-cols-2 lg:grid-cols-3',
        asDialog ? 'xl:grid-cols-3' : 'xl:grid-cols-4',
      )}
    >
      {nodes.map((node) => (
        <CatalogNodeCard
          key={node.id}
          node={node}
          orgName={orgName}
          busy={pending === node.id}
          disabled={disabled}
          onInstall={onInstall}
          onUninstall={onUninstall && handleUninstall}
          onUpdate={onUpdate}
        />
      ))}
    </div>
  )
}
