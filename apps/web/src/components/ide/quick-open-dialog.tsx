import { useMemo, useState } from 'react'
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from 'cmdk'
import type { GeneratedFile } from '@awaitstep/codegen'
import { useShallow } from 'zustand/react/shallow'
import { dirname } from '../../lib/ide/file-tree'
import {
  searchFiles,
  splitHighlights,
  type FileMatch,
  type OpenableFile,
} from '../../lib/ide/quick-open'
import { cn } from '../../lib/utils'
import { useIdeStore } from '../../stores/ide-store'
import {
  SPOTLIGHT_GROUP_CLASS,
  SPOTLIGHT_INPUT_CLASS,
  SPOTLIGHT_ITEM_CLASS,
  SPOTLIGHT_ROW_CLASS,
  SpotlightDialog,
  SpotlightResults,
  SpotlightSearchRow,
} from '../ui/spotlight'
import { FileIcon } from './file-icon'
import { useFileLabel } from './file-labels-context'

interface QuickOpenDialogProps {
  files: ReadonlyMap<string, GeneratedFile>
  /** Read-only files, listed after the ones that can be edited. */
  libraryPaths?: ReadonlySet<string>
  /** The project's own files; any other is generated. Without it, every file is the project's. */
  projectPaths?: ReadonlySet<string>
}

type FileGroup = 'Steps' | 'Project' | 'Scripts & nodes' | 'Generated'

/** The order the Files list has them in. */
const GROUPS: readonly FileGroup[] = ['Steps', 'Project', 'Scripts & nodes', 'Generated']

interface GroupedFile extends OpenableFile {
  group: FileGroup
  role: GeneratedFile['role']
}

export function QuickOpenDialog({ files, libraryPaths, projectPaths }: QuickOpenDialogProps) {
  const { open, closeDialog, openFile } = useIdeStore(
    useShallow((s) => ({
      open: s.dialog === 'quickOpen',
      closeDialog: s.closeDialog,
      openFile: s.openFile,
    })),
  )
  const [query, setQuery] = useState('')
  const labels = useFileLabel()
  const listed = useMemo(() => {
    function groupOf(path: string, role: GeneratedFile['role']): FileGroup {
      if (role === 'source') return 'Steps'
      if (libraryPaths?.has(path)) return 'Scripts & nodes'
      return !projectPaths || projectPaths.has(path) ? 'Project' : 'Generated'
    }
    return [...files]
      .map(([path, { role }]): GroupedFile => ({
        path,
        title: labels.title(path),
        shownPath: labels.path(path),
        group: groupOf(path, role),
        role,
      }))
      .sort((a, b) => a.shownPath.localeCompare(b.shownPath, 'en'))
  }, [files, labels, libraryPaths, projectPaths])
  const results = useMemo(() => searchFiles(query, listed), [query, listed])
  // The best match leads a search, whatever its group.
  const grouped = query.trim() === '' && new Set(listed.map((file) => file.group)).size > 1

  function handleOpenChange(next: boolean) {
    if (next) return
    closeDialog()
    setQuery('')
  }

  function handleSelect(path: string) {
    openFile(path)
    handleOpenChange(false)
  }

  function renderItem(result: FileMatch<GroupedFile>) {
    return <QuickOpenItem key={result.file.path} result={result} onSelect={handleSelect} />
  }

  return (
    <SpotlightDialog
      open={open}
      onOpenChange={handleOpenChange}
      title="Go to file"
      className="rounded-md"
    >
      <Command shouldFilter={false} loop className="flex flex-col">
        <SpotlightSearchRow>
          <CommandInput
            autoFocus
            value={query}
            onValueChange={setQuery}
            placeholder="Go to a step or file"
            className={SPOTLIGHT_INPUT_CLASS}
          />
        </SpotlightSearchRow>
        <CommandList>
          <SpotlightResults>
            <CommandEmpty className="px-3 py-10 text-center text-sm text-muted-foreground">
              No files match “{query}”
            </CommandEmpty>
            {grouped
              ? GROUPS.map((group) => {
                  const inGroup = results.filter((result) => result.file.group === group)
                  if (inGroup.length === 0) return null
                  return (
                    <CommandGroup key={group} heading={group} className={SPOTLIGHT_GROUP_CLASS}>
                      {inGroup.map(renderItem)}
                    </CommandGroup>
                  )
                })
              : results.map(renderItem)}
          </SpotlightResults>
        </CommandList>
      </Command>
    </SpotlightDialog>
  )
}

function QuickOpenItem({
  result: { file, positions },
  onSelect,
}: {
  result: FileMatch<GroupedFile>
  onSelect: (path: string) => void
}) {
  // A step's name is not its file's, so its whole path is shown.
  const place = file.shownPath.endsWith(file.title) ? dirname(file.shownPath) : file.shownPath

  function handleSelect() {
    onSelect(file.path)
  }

  return (
    <CommandItem
      value={file.path}
      onSelect={handleSelect}
      className={cn(SPOTLIGHT_ROW_CLASS, SPOTLIGHT_ITEM_CLASS, 'rounded-md')}
    >
      <span className="flex min-w-0 items-center gap-2.5">
        <FileIcon role={file.role} className="size-4" />
        <span className="truncate">
          <Highlighted segments={splitHighlights(file.title, positions, 0)} />
        </span>
      </span>
      {place && <span className="min-w-0 truncate text-xs text-muted-foreground">{place}</span>}
    </CommandItem>
  )
}

function Highlighted({ segments }: { segments: { text: string; hit: boolean }[] }) {
  return (
    <>
      {segments.map((segment, index) =>
        segment.hit ? (
          <span key={index} className="font-semibold text-primary-ink">
            {segment.text}
          </span>
        ) : (
          <span key={index}>{segment.text}</span>
        ),
      )}
    </>
  )
}
