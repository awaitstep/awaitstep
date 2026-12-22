import { useMemo, type ReactNode } from 'react'
import { Package, X } from 'lucide-react'
import { IDE_SHORTCUTS, formatShortcut } from '../../../lib/ide/shortcuts'
import { isMacPlatform } from '../../../lib/platform'
import { useIdeLayoutStore } from '../../../stores/ide-layout-store'
import { useIdeStore } from '../../../stores/ide-store'
import type { ApiLibraryTreeItem } from '../../../lib/library-api'
import { manifestSummary } from '../../../lib/library/manifest-summary'
import { Button } from '../../ui/button'
import { DynamicFields } from '../../canvas/dynamic-fields'
import { KIND_LABEL } from '../../library/library-format'
import { LibraryKindTile } from '../../library/parts/library-kind-tile'
import { AboutSection } from './about-section'
import { DetailsEmpty, DetailsRow, DetailsSection } from './details-section'
import { UsedBySection } from './used-by-section'
import { VersionsSection } from './versions-section'

interface LibraryDetailsProps {
  item: ApiLibraryTreeItem | null
  /** A file's text as the editor has it, drafts included; undefined while loading. */
  sourceOf: (path: string) => string | undefined
  canEdit: boolean
  onRestore: (item: ApiLibraryTreeItem, version: string) => void
  onHistory: (item: ApiLibraryTreeItem) => void
}

function noop() {}

function defaultsOf(schema: Record<string, { default?: unknown }>): Record<string, unknown> {
  return Object.fromEntries(Object.entries(schema).map(([key, field]) => [key, field.default]))
}

/**
 * The side pane's Details: what the item is, how a node looks on the canvas,
 * its versions, its packages and who uses it. Read from the files as edited.
 */
export function LibraryDetails({
  item,
  sourceOf,
  canEdit,
  onRestore,
  onHistory,
}: LibraryDetailsProps) {
  const openFile = useIdeStore((s) => s.openFile)
  const summary = useMemo(() => (item ? manifestSummary(item, sourceOf) : null), [item, sourceOf])

  if (!item) {
    return (
      <DetailsFrame>
        <p className="p-4 text-xs text-muted-foreground">
          Pick a module or a node to see its details.
        </p>
      </DetailsFrame>
    )
  }

  // The node.json name as edited; the item's own while that file has none to read.
  const manifestName = summary?.rows.find((row) => row.label === 'name')?.value
  const previewName = manifestName && manifestName !== '—' ? manifestName : item.name

  function handleOpenFile() {
    if (summary) openFile(summary.path)
  }

  function handleRestore(version: string) {
    onRestore(item!, version)
  }

  function handleHistory() {
    onHistory(item!)
  }

  const settings = summary?.configSchema ?? {}
  const dependencies = summary?.dependencies ?? []

  return (
    <DetailsFrame>
      <div className="flex items-center gap-3 border-b border-border px-4 py-3.5">
        <LibraryKindTile kind={item.kind} className="size-9 rounded-lg text-xs" />
        <div className="flex min-w-0 flex-1 flex-col gap-0.5">
          <span className="truncate text-sm font-semibold text-foreground">{item.name}</span>
          <span className="truncate text-2xs text-muted-foreground">
            {KIND_LABEL[item.kind]} · {item.slug}
          </span>
        </div>
      </div>
      <AboutSection item={item} summary={summary} canEdit={canEdit} onOpen={handleOpenFile} />
      {item.kind === 'node' && (
        <DetailsSection title="On the canvas">
          <div className="flex flex-col gap-3 rounded-lg border border-border bg-background p-3">
            <div className="flex items-center gap-2">
              <LibraryKindTile kind="node" className="size-6 rounded-md text-2xs" />
              <span className="truncate text-sm font-semibold text-foreground">{previewName}</span>
            </div>
            {Object.keys(settings).length > 0 ? (
              <DynamicFields
                configSchema={settings}
                data={defaultsOf(settings)}
                onChange={noop}
                readOnly
              />
            ) : (
              <DetailsEmpty>No settings to fill in.</DetailsEmpty>
            )}
          </div>
        </DetailsSection>
      )}
      <VersionsSection
        item={item}
        canEdit={canEdit}
        onRestore={handleRestore}
        onHistory={handleHistory}
      />
      {dependencies.length > 0 && (
        <DetailsSection title="Packages">
          <ul className="flex flex-col">
            {dependencies.map((dep) => (
              <DetailsRow key={dep.name} icon={<Package />} note={dep.range}>
                {dep.name}
              </DetailsRow>
            ))}
          </ul>
        </DetailsSection>
      )}
      <UsedBySection item={item} />
    </DetailsFrame>
  )
}

/** The pane's bar, like the Code view's canvas pane, over what scrolls. */
function DetailsFrame({ children }: { children: ReactNode }) {
  const togglePreview = useIdeLayoutStore((s) => s.togglePreview)
  const hint = formatShortcut(IDE_SHORTCUTS.togglePreview, isMacPlatform())

  return (
    <div aria-label="Details" className="flex h-full min-h-0 flex-col bg-card">
      <div className="flex h-11 shrink-0 items-center justify-between gap-2 border-b border-border pl-4 pr-2">
        <span className="text-xs font-semibold text-foreground">Details</span>
        <Button
          type="button"
          variant="ghost"
          size="icon"
          onClick={togglePreview}
          title={`Hide details (${hint})`}
          aria-label="Hide details"
          className="size-7 text-muted-foreground"
        >
          <X />
        </Button>
      </div>
      <div className="min-h-0 flex-1 overflow-auto">{children}</div>
    </div>
  )
}
