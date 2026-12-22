import { Rocket } from 'lucide-react'
import type { ApiLibraryTreeItem } from '../../lib/library-api'
import { IDE_SHORTCUTS, formatShortcut } from '../../lib/ide/shortcuts'
import { isMacPlatform } from '../../lib/platform'
import { Badge } from '../ui/badge'
import { Button } from '../ui/button'
import { ShellLink } from '../ui/shell-link'
import { LibraryKindTile } from '../library/parts/library-kind-tile'

interface LibraryIdeHeaderProps {
  libraryHref: string
  placeName: string
  item: ApiLibraryTreeItem | null
  dirtyCount: number
  saving: boolean
  canEdit: boolean
  onSave: () => void
  /** "Publish v1.4.3", or why it can't publish yet. */
  publish: { label: string; disabledReason: string | null } | null
  onPublish: () => void
}

/** The Library IDE's top bar (28d): where you are, Save all while something is unsaved, and Publish. */
export function LibraryIdeHeader({
  libraryHref,
  placeName,
  item,
  dirtyCount,
  saving,
  canEdit,
  onSave,
  publish,
  onPublish,
}: LibraryIdeHeaderProps) {
  const isMac = isMacPlatform()

  return (
    <header className="flex h-14 shrink-0 items-center gap-2 border-b border-border bg-card px-4 text-sm">
      <nav aria-label="Breadcrumb" className="flex min-w-0 items-center gap-2">
        <ShellLink href={libraryHref} className="text-muted-foreground hover:text-foreground">
          Scripts & nodes
        </ShellLink>
        {item && (
          <>
            <span aria-hidden="true" className="text-muted-foreground/60">
              /
            </span>
            <span className="flex min-w-0 items-center gap-1.5">
              <LibraryKindTile kind={item.kind} className="size-5 rounded-md text-2xs" />
              <span className="truncate font-semibold text-foreground">{item.name}</span>
            </span>
          </>
        )}
      </nav>
      {item && (
        <Badge variant="neutral">{item.latestVersion ? `v${item.latestVersion}` : 'draft'}</Badge>
      )}
      <Badge variant="neutral">{placeName}</Badge>
      <span className="flex-1" />
      {canEdit && dirtyCount > 0 && (
        <span className="px-2 text-xs text-status-warning">{dirtyCount} unsaved</span>
      )}
      {canEdit && (saving || dirtyCount > 0) && (
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={onSave}
          loading={saving}
          title={`Save all changes (${formatShortcut(IDE_SHORTCUTS.save, isMac)})`}
          className="h-8 px-3 text-xs"
        >
          Save all
        </Button>
      )}
      {canEdit && publish && (
        <Button
          type="button"
          size="sm"
          className="h-8 gap-1.5 px-2.5 text-xs"
          onClick={onPublish}
          disabled={publish.disabledReason !== null}
          title={publish.disabledReason ?? undefined}
        >
          <Rocket aria-hidden="true" />
          {publish.label}
        </Button>
      )}
    </header>
  )
}
