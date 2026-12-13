import { Lock } from 'lucide-react'
import type { ItemVersionRow } from '@awaitstep/ir'
import { timeAgo } from '../../../lib/time'
import { Badge } from '../../ui/badge'
import { LoadMoreButton } from '../../ui/load-more-button'
import { ShellLink } from '../../ui/shell-link'
import { OverviewCard } from '../../workspaces/parts/overview-card'
import { DeployLink, deployBlockedReason } from './deploy-link'

interface VersionsCardProps {
  /** Where a version opens: the editor at that version. */
  versionHref: (versionId: string) => string
  /** Deploy, set to that version; left out for someone who can't deploy. */
  deployHref?: (versionId: string) => string
  /** Ones live on some account are tagged "deployed", with nothing to deploy. */
  versions: ItemVersionRow[]
  hasMore: boolean
  loadingMore: boolean
  onLoadMore: () => void
}

/** Versions (`WorkflowDetail`): newest first, who saved each, Deploy on the ones not live. */
export function VersionsCard({
  versionHref,
  deployHref,
  versions,
  hasMore,
  loadingMore,
  onLoadMore,
}: VersionsCardProps) {
  return (
    <OverviewCard title="Versions">
      {versions.length === 0 ? (
        <p className="px-5 py-6 text-sm text-muted-foreground">
          Nothing saved yet. Open the editor to build it.
        </p>
      ) : (
        <ul className="divide-y divide-border">
          {versions.map((v) => {
            const live = v.live
            return (
              <li key={v.id} className="flex flex-wrap items-center gap-3 px-5 py-3">
                <ShellLink
                  href={versionHref(v.id)}
                  className="font-mono text-sm font-semibold text-foreground "
                  title="Open this version"
                >
                  v{v.version}
                </ShellLink>
                {live && <Badge variant="success">Deployed</Badge>}
                {v.locked && (
                  <Badge variant="warning">
                    <Lock aria-hidden="true" className="size-3" />
                    locked
                  </Badge>
                )}
                <span className="min-w-0 flex-1 truncate text-xs text-muted-foreground">
                  {v.createdByName ?? ''}
                </span>
                <span className="text-xs text-muted-foreground">{timeAgo(v.createdAt)}</span>
                {!live && deployHref && (
                  <DeployLink
                    href={deployHref(v.id)}
                    label="Deploy"
                    blockedReason={deployBlockedReason(v.locked, v.deployBlocked)}
                  />
                )}
              </li>
            )
          })}
        </ul>
      )}
      {hasMore && (
        <div className="px-5 pb-3">
          <LoadMoreButton hasMore={hasMore} loading={loadingMore} onClick={onLoadMore} />
        </div>
      )}
    </OverviewCard>
  )
}
