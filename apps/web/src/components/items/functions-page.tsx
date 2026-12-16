import type { WorkspaceSlugs } from '../../lib/dashboard-paths'
import type { ItemKind } from '../../types/dashboard/items'
import { ImportItemDialog } from './import-item-dialog'
import { ItemListPage, type ItemListRowProps } from './item-list-page'
import { FunctionRow } from './parts/function-row'

interface FunctionsPageProps {
  slugs: WorkspaceSlugs
  /** `?new=import` opens the import dialog (the top bar's Import). */
  dialog: string | undefined
  onCloseDialog: () => void
}

/** The one kind Import takes here. */
const FUNCTION: readonly ItemKind[] = ['script']

const DESCRIPTION = {
  editor:
    'Only people with access to this workspace see these. Share one to let other workspaces call it.',
  readOnly:
    'You can open functions and read their overview. Building, deploying and sharing need an Editor.',
}

const PHONE_NOTE =
  'Editing a function needs a bigger screen. On a phone you can open it and read its overview.'

function renderRow(props: ItemListRowProps) {
  return <FunctionRow key={props.item.id} {...props} />
}

/** `/{org}/{project}/{workspace}/functions`: the same list as Workflows, for functions. */
export function FunctionsPage({ slugs, dialog, onCloseDialog }: FunctionsPageProps) {
  function handleDialogChange(open: boolean) {
    if (!open) onCloseDialog()
  }

  function renderDialog({ readOnly }: { readOnly: boolean }) {
    if (dialog !== 'import' || readOnly) return null
    return (
      <ImportItemDialog open onOpenChange={handleDialogChange} slugs={slugs} kinds={FUNCTION} />
    )
  }

  return (
    <ItemListPage
      slugs={slugs}
      kind="script"
      noun="functions"
      description={DESCRIPTION}
      phoneNote={PHONE_NOTE}
      renderRow={renderRow}
      renderDialog={renderDialog}
    />
  )
}
