import { Plus } from 'lucide-react'
import { useEditRequest, useRequestEditAccess } from '../../data/dashboard/requests'
import { withNewDialog, workspacePath, type WorkspaceSlugs } from '../../lib/dashboard-paths'
import type { ItemKind } from '../../types/dashboard/items'
import { Button, buttonVariants } from '../ui/button'
import { RequestAction } from '../ui/request-action'
import { RolePill } from '../ui/role-pill'
import { ShellLink } from '../ui/shell-link'
import { ITEM_KIND_LABEL, ITEM_KIND_PAGE } from './item-kind'
import { NewItemDialog } from './new-item-dialog'
import { useNewItem, type NewItem } from './use-new-item'

const newLabel = (kind: ItemKind) => `New ${ITEM_KIND_LABEL[kind].toLowerCase()}`

interface NewItemButtonProps {
  slugs: WorkspaceSlugs
  kind: ItemKind
  /** While the list loads the button shows, disabled (`LoadingState`). */
  disabled?: boolean
  variant?: 'default' | 'outline'
  size?: 'sm' | 'default'
  /** Shared by buttons side by side; its owner renders the one dialog. */
  newItem?: NewItem
}

/** New workflow / New function: opens the dialog that names it, then its editor. */
export function NewItemButton({
  slugs,
  kind,
  disabled,
  variant = 'default',
  size = 'sm',
  newItem: shared,
}: NewItemButtonProps) {
  const own = useNewItem()
  const newItem = shared ?? own

  function handleClick() {
    newItem.start(kind)
  }

  const label = newLabel(kind)
  const icon = variant === 'default' ? <Plus aria-hidden="true" /> : null

  return (
    <>
      <Button type="button" variant={variant} size={size} onClick={handleClick} disabled={disabled}>
        {icon}
        {label}
      </Button>
      {!shared && own.dialog && <NewItemDialog slugs={slugs} {...own.dialog} />}
    </>
  )
}

interface ImportItemButtonProps {
  /** The page that opens the import dialog on `?new=import`. */
  pagePath: string
}

/** Import: opens the page's import dialog, which takes a workflow or a function file. */
export function ImportItemButton({ pagePath }: ImportItemButtonProps) {
  return (
    <ShellLink
      href={withNewDialog(pagePath, 'import')}
      className={buttonVariants({ variant: 'outline', size: 'sm' })}
    >
      Import
    </ShellLink>
  )
}

interface EditAccessRequestProps {
  slugs: WorkspaceSlugs
}

/** A Viewer's "Viewer" pill and Ask for edit access → "Asked Ama Mensah" (`ViewerWorkflows`). */
export function EditAccessRequest({ slugs }: EditAccessRequestProps) {
  const request = useEditRequest(slugs)
  const ask = useRequestEditAccess(slugs)
  const sent = request.data ?? ask.data ?? null
  const sentLabel = sent ? `Asked ${sent.to.name}` : 'Asked'

  function handleRequest() {
    ask.mutate()
  }

  return (
    <>
      <RolePill role="viewer" />
      <RequestAction
        label="Ask for edit access"
        sentLabel={sentLabel}
        requested={sent !== null}
        onRequest={handleRequest}
      />
    </>
  )
}

interface ItemActionsProps {
  slugs: WorkspaceSlugs
  kind: ItemKind
  readOnly: boolean
  loading: boolean
}

/** The top bar of Workflows and Functions: Import + New, or a Viewer's request. */
export function ItemActions({ slugs, kind, readOnly, loading }: ItemActionsProps) {
  if (readOnly) return <EditAccessRequest slugs={slugs} />
  const listPath = workspacePath(slugs, ITEM_KIND_PAGE[kind])
  return (
    <>
      {!loading && <ImportItemButton pagePath={listPath} />}
      <NewItemButton slugs={slugs} kind={kind} disabled={loading} />
    </>
  )
}
