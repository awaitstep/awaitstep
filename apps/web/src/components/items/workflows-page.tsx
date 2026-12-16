import type { WorkspaceSlugs } from '../../lib/dashboard-paths'
import type { ItemKind } from '../../types/dashboard/items'
import { ImportItemDialog } from './import-item-dialog'
import { ItemListPage, type ItemListRowProps } from './item-list-page'
import { WorkflowRow } from './parts/workflow-row'

interface WorkflowsPageProps {
  slugs: WorkspaceSlugs
  /** `?new=import` opens the import dialog (the top bar's Import, or an empty workspace's). */
  dialog: string | undefined
  onCloseDialog: () => void
}

/** The one kind Import takes here. */
const WORKFLOW: readonly ItemKind[] = ['workflow']

const DESCRIPTION = {
  editor:
    'Only people with access to this workspace see these. Share one to let other workspaces call it.',
  readOnly:
    'You can open workflows and read their runs. Building, deploying and sharing need an Editor.',
}

const PHONE_NOTE =
  'Editing a workflow’s graph needs a bigger screen. On a phone you can read runs, retry, and deploy or roll back.'

function renderRow(props: ItemListRowProps) {
  return <WorkflowRow key={props.item.id} {...props} />
}

/** `/{org}/{project}/{workspace}/workflows`: the `Workflows` and `ViewerWorkflows` boards. */
export function WorkflowsPage({ slugs, dialog, onCloseDialog }: WorkflowsPageProps) {
  function handleDialogChange(open: boolean) {
    if (!open) onCloseDialog()
  }

  function renderDialog({ readOnly }: { readOnly: boolean }) {
    if (dialog !== 'import' || readOnly) return null
    return (
      <ImportItemDialog open onOpenChange={handleDialogChange} slugs={slugs} kinds={WORKFLOW} />
    )
  }

  return (
    <ItemListPage
      slugs={slugs}
      kind="workflow"
      noun="workflows"
      description={DESCRIPTION}
      phoneNote={PHONE_NOTE}
      renderRow={renderRow}
      renderDialog={renderDialog}
    />
  )
}
