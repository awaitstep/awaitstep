import { History } from 'lucide-react'
import { useLibraryVersions } from '../../../data/dashboard/library'
import type { ApiLibraryTreeItem, ApiLibraryVersion } from '../../../lib/library-api'
import { timeAgoOrDay } from '../../../lib/time'
import { Badge } from '../../ui/badge'
import { Button } from '../../ui/button'
import { DetailsEmpty, DetailsRow, DetailsSection } from './details-section'

interface VersionsSectionProps {
  item: ApiLibraryTreeItem
  canEdit: boolean
  onRestore: (version: string) => void
  onHistory: () => void
}

/** The kept versions (at most three), the newest current, Restore on the older ones. */
export function VersionsSection({ item, canEdit, onRestore, onHistory }: VersionsSectionProps) {
  const versions = useLibraryVersions(item.id)
  const list = versions.data ?? []
  return (
    <DetailsSection
      title="Versions"
      action={
        list.length > 0 ? (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={onHistory}
            className="-mr-2 h-6 gap-1.5 px-2 text-2xs text-muted-foreground"
          >
            <History className="size-3" />
            History
          </Button>
        ) : undefined
      }
      note={
        list.length > 1 && canEdit ? 'Restore starts the next version from that code.' : undefined
      }
    >
      {versions.isPending ? (
        <DetailsEmpty>Loading…</DetailsEmpty>
      ) : list.length === 0 ? (
        <DetailsEmpty>Nothing published yet.</DetailsEmpty>
      ) : (
        <ul className="flex flex-col">
          {list.map((version, index) => (
            <VersionRow
              key={version.version}
              version={version}
              current={index === 0}
              onRestore={canEdit && index > 0 ? onRestore : undefined}
            />
          ))}
        </ul>
      )}
    </DetailsSection>
  )
}

function VersionRow({
  version,
  current,
  onRestore,
}: {
  version: ApiLibraryVersion
  current: boolean
  onRestore?: (version: string) => void
}) {
  function handleRestore() {
    onRestore?.(version.version)
  }

  let note
  if (current) note = <Badge variant="neutral">Current</Badge>
  else if (onRestore) {
    note = (
      <Button
        type="button"
        variant="outline"
        size="sm"
        onClick={handleRestore}
        className="h-6 px-2 text-2xs"
      >
        Restore
      </Button>
    )
  }

  return (
    <DetailsRow note={note}>
      v{version.version}
      <span className="ml-2 text-2xs text-muted-foreground">
        {version.publishedBy ? `${version.publishedBy.name} · ` : ''}
        {timeAgoOrDay(version.publishedAt)}
      </span>
    </DetailsRow>
  )
}
