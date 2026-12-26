import type { KeySlugs } from '../../lib/dashboard-api'
import { EditKeyDialog } from './edit-key-dialog'
import type { KeyChange } from './parts/key-row-actions'
import { RegenerateKeyDialog } from './regenerate-key-dialog'

interface KeyChangeDialogProps {
  slugs: KeySlugs
  change: KeyChange
  onClose: () => void
}

/** The dialog for what a keys table's row asked to change; closed, focus is back on the row. */
export function KeyChangeDialog({ slugs, change, onClose }: KeyChangeDialogProps) {
  const Dialog = change.kind === 'edit' ? EditKeyDialog : RegenerateKeyDialog

  function handleCloseAutoFocus(event: Event) {
    event.preventDefault()
    change.opener?.focus()
  }

  return (
    <Dialog
      slugs={slugs}
      apiKey={change.key}
      onClose={onClose}
      onCloseAutoFocus={handleCloseAutoFocus}
    />
  )
}
