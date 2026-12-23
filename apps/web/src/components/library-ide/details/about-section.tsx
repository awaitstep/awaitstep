import { FileJson, Pencil } from 'lucide-react'
import type { ApiLibraryTreeItem } from '../../../lib/library-api'
import { draftFolderOf } from '../../../lib/library/ide-index'
import type { ManifestSummary } from '../../../lib/library/manifest-summary'
import { cn } from '../../../lib/utils'
import { Badge } from '../../ui/badge'
import { Button } from '../../ui/button'
import { DetailsEmpty, DetailsSection } from './details-section'

const LABEL: Record<string, string> = {
  id: 'ID',
  name: 'Name',
  description: 'Description',
  category: 'Category',
  version: 'Version',
  import: 'Import as',
}

interface AboutSectionProps {
  item: ApiLibraryTreeItem
  /** Null while the item's file loads. */
  summary: ManifestSummary | null
  canEdit: boolean
  onOpen: () => void
}

/** What the item's own file says of it, and the way to that file. */
export function AboutSection({ item, summary, canEdit, onOpen }: AboutSectionProps) {
  const file = item.kind === 'module' ? 'package.json' : 'node.json'
  const unpublished =
    item.latestVersion === null || (item.kind === 'node' && draftFolderOf(item) !== null)
  // A node's file is its newest folder's: with no version started, that one is published and fixed.
  const editable = canEdit && (item.kind === 'module' || draftFolderOf(item) !== null)
  // The pane's title already says these, unless the file disagrees with it.
  const rows = summary?.rows.filter(
    ({ label, value }) =>
      !(label === 'id' && value === item.slug) &&
      !(label === 'name' && (value === item.name || value === item.slug)),
  )

  return (
    <DetailsSection
      title="About"
      action={
        summary && (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={onOpen}
            title={summary.path}
            className="-mr-2 h-6 gap-1.5 px-2 text-2xs text-muted-foreground"
          >
            {editable ? <Pencil className="size-3" /> : <FileJson className="size-3" />}
            {editable ? 'Edit' : 'Open'} {file}
          </Button>
        )
      }
    >
      {rows ? (
        <dl className="flex flex-col gap-2 text-xs">
          {rows.map(({ label, value }) => (
            <div key={label} className="flex items-start gap-3">
              <dt className="w-20 shrink-0 text-muted-foreground">{LABEL[label] ?? label}</dt>
              <dd
                className={cn(
                  'flex min-w-0 flex-1 items-center gap-2 break-words text-foreground',
                  label === 'import' && 'font-mono',
                )}
              >
                <span className="min-w-0 break-words">{value}</span>
                {label === 'version' && unpublished && (
                  <Badge variant="warning">Not published</Badge>
                )}
              </dd>
            </div>
          ))}
        </dl>
      ) : (
        <DetailsEmpty>Loading…</DetailsEmpty>
      )}
    </DetailsSection>
  )
}
