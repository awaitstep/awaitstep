import { useId, useRef, useState, type ReactNode, type SubmitEvent } from 'react'
import { Code, Upload, Workflow } from 'lucide-react'
import { useImportItem } from '../../data/dashboard/items'
import { itemPath, type WorkspaceSlugs } from '../../lib/dashboard-paths'
import { MAX_IMPORT_BYTES, parseImportFile, TOO_LARGE } from '../../lib/workflows/import-file'
import { failureText } from '../../lib/action-toast'
import type { CreatedItem, ItemKind } from '../../types/dashboard/items'
import { useGoTo } from '../navigation/router-shell-link'
import { Button } from '../ui/button'
import { FieldGroup } from '../ui/form-field'
import { FileCard } from '../ui/file-card'
import { ModalDialog } from '../ui/modal-dialog'
import { Tile } from '../ui/tile'

const ACCEPT = '.json,application/json'
const ONE_FILE = 'Drop one file at a time.'
const UNREADABLE = 'That file couldn’t be read.'

const CARD: Record<ItemKind, { title: string; description: string; icon: ReactNode }> = {
  workflow: {
    title: 'Workflow',
    description: 'Drop a workflow file here, or click to choose.',
    icon: (
      <Tile tone="ok" size="sm">
        <Workflow />
      </Tile>
    ),
  },
  script: {
    title: 'Function',
    description: 'Drop a function file here, or click to choose.',
    icon: (
      <Tile tone="info" size="sm">
        <Code />
      </Tile>
    ),
  },
}

const TITLE = {
  workflow: 'Import a workflow',
  script: 'Import a function',
  both: 'Import a workflow or function',
} as const

interface Picked {
  kind: ItemKind
  file: File
  content: string
}

interface ImportItemDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  slugs: WorkspaceSlugs
  /** The kinds this page imports: one card each. A file must be of the card's kind. */
  kinds: readonly ItemKind[]
}

/**
 * Import: an exported workflow or function file becomes a draft in this
 * workspace (D-P2-2), opened in the editor. The card a file is picked or
 * dropped on is its kind, chosen once and never changed: a file of the other
 * kind is refused before anything is created.
 */
export function ImportItemDialog({ open, onOpenChange, slugs, kinds }: ImportItemDialogProps) {
  const formId = useId()
  const goTo = useGoTo()
  const importItem = useImportItem(slugs, { onImported: openImported })
  const [picked, setPicked] = useState<Picked | null>(null)
  const [refused, setRefused] = useState<{ kind: ItemKind; message: string } | null>(null)
  // Each pick's number: a slow read that ends after a newer pick is dropped.
  const latestPick = useRef(0)

  async function handleFiles(kind: ItemKind, files: File[]) {
    // An import under way keeps its file: the cards are disabled meanwhile.
    if (importItem.isPending) return
    const pick = ++latestPick.current
    importItem.reset()
    setPicked(null)
    const result = await readPick(kind, files)
    if (pick !== latestPick.current) return
    if (typeof result === 'string') {
      setRefused({ kind, message: result })
      return
    }
    setRefused(null)
    setPicked(result)
  }

  /** The picked file read and checked as this card's kind, or why it was refused. */
  async function readPick(kind: ItemKind, files: File[]): Promise<Picked | string> {
    const file = files[0]
    if (files.length !== 1 || !file) return ONE_FILE
    if (file.size > MAX_IMPORT_BYTES) return TOO_LARGE
    let content: string
    try {
      content = await file.text()
    } catch {
      return UNREADABLE
    }
    try {
      parseImportFile(content, file.name, kind)
    } catch (error) {
      return error instanceof Error ? error.message : String(error)
    }
    return { kind, file, content }
  }

  function pickedFile(kind: ItemKind): File | null {
    return picked?.kind === kind ? picked.file : null
  }

  function handleSubmit(event: SubmitEvent) {
    event.preventDefault()
    if (!picked) return
    importItem.mutate({ fileName: picked.file.name, content: picked.content, kind: picked.kind })
  }

  function openImported(item: CreatedItem) {
    goTo(itemPath(slugs, item))
  }

  function handleCancel() {
    onOpenChange(false)
  }

  function errorFor(kind: ItemKind): string | undefined {
    if (refused?.kind === kind) return refused.message
    if (picked?.kind === kind) return failureText(importItem.error, 'Couldn’t import the file.')
    return undefined
  }

  const both = kinds.length > 1
  const title = both ? TITLE.both : TITLE[kinds[0]!]
  const legend = both ? 'What are you importing?' : 'File'
  const cardsClass = both ? 'grid grid-cols-1 gap-2 sm:grid-cols-2' : undefined
  const cardLayout = both ? 'row' : 'stacked'
  const importDisabled = !picked || importItem.isPending
  const actions = (
    <>
      <Button type="button" variant="outline" onClick={handleCancel}>
        Cancel
      </Button>
      <Button type="submit" form={formId} disabled={importDisabled}>
        Import
      </Button>
    </>
  )

  const cards = kinds.map((kind) => (
    <FileCard
      key={kind}
      title={CARD[kind].title}
      description={CARD[kind].description}
      leading={CARD[kind].icon}
      accept={ACCEPT}
      file={pickedFile(kind)}
      onFiles={(files) => void handleFiles(kind, files)}
      disabled={importItem.isPending}
      layout={cardLayout}
      invalid={errorFor(kind) !== undefined}
    />
  ))
  // One refusal at a time, drawn under the cards: under one of two side by side it is squeezed.
  const error = kinds.map(errorFor).find((message) => message !== undefined)

  return (
    <ModalDialog
      open={open}
      onOpenChange={onOpenChange}
      size="md"
      leading={
        <Tile tone="info" size="lg">
          <Upload />
        </Tile>
      }
      title={title}
      description="A .json file exported from AwaitStep."
      actions={actions}
      catchFileDrops
    >
      <form id={formId} onSubmit={handleSubmit}>
        <FieldGroup legend={legend} error={error} messageAt="end">
          <div className={cardsClass}>{cards}</div>
        </FieldGroup>
      </form>
    </ModalDialog>
  )
}
