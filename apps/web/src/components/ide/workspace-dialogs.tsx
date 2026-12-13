import { actionToast, LONG_TOAST_MS } from '../../lib/action-toast'
import { describeHandlerDeclarations, type HandlerConversionPreview } from '../../lib/api-client'
import { useFileLabel } from './file-labels-context'
import { surfaceSwitchTarget } from '../../lib/workflows/surfaces'
import type { ProjectFilesController } from '../../hooks/use-project-files'
import { useIdeStore } from '../../stores/ide-store'
import { ConfirmDialog } from '../ui/confirm-dialog'
import { discardAllGraphOps } from '../../lib/ide/graph-ops-actions'
import { UnsavedChangesDialog } from '../workflows/unsaved-changes-dialog'
import { CloseDirtyDialog } from './close-dirty-dialog'
import { RemoveNodeDialog } from './remove-node-dialog'
import { describeConversion, describeFolderDelete } from './workspace-notices'

interface WorkspaceDialogsProps {
  /** The stored project files: what a folder delete removes. */
  storedPaths: ReadonlySet<string>
  projectFiles: ProjectFilesController
  /**
   * What the conversion will do. The query lives in the always-mounted
   * workspace, not here: this unmounts in a narrow window, and its observer
   * going with it would let the cache drop the plan under an open dialog.
   */
  conversionPreview: {
    data: HandlerConversionPreview | undefined
    error: Error | null
    isPending: boolean
  }
}

/**
 * The dialogs that act on project files: rename, delete, convert to handler
 * modules, remove a node, and the Save / Don't save question for closing
 * unsaved tabs.
 * Which one is open lives in the session store, so this reads it directly.
 */
export function WorkspaceDialogs({
  storedPaths,
  projectFiles,
  conversionPreview,
}: WorkspaceDialogsProps) {
  const dialog = useIdeStore((s) => s.dialog)
  const dialogTarget = useIdeStore((s) => s.dialogTarget)
  const labels = useFileLabel()
  const closeDialog = useIdeStore((s) => s.closeDialog)
  const closeFiles = useIdeStore((s) => s.closeFiles)
  const clearDraft = useIdeStore((s) => s.clearDraft)

  function handleDialogOpenChange(open: boolean) {
    if (!open) closeDialog()
  }

  function handleConvert() {
    closeDialog()
    void projectFiles.convertHandlers().then((result) => {
      if (!result || result.deploymentConfigUpdated) return
      const facts = describeHandlerDeclarations(result.declarations)
      if (facts.length > 0) {
        // Instructions to act on: as long as a toast with an action.
        actionToast.info(`Declare in the deployment config before deploying: ${facts.join('; ')}`, {
          description: 'There is no stored deployment config yet to carry them.',
          duration: LONG_TOAST_MS,
        })
      }
    })
  }

  function handleDelete() {
    const path = dialogTarget
    closeDialog()
    if (path) void projectFiles.deleteFile(path)
  }

  function handleDeleteFolder() {
    const dir = dialogTarget
    closeDialog()
    if (dir) void projectFiles.deleteFolder(dir)
  }

  // Save, then close: a tab whose save failed stays open, dirty dot and all,
  // because closing it would drop the only copy of the edit. One batch, so
  // several step files become one version.
  function handleCloseSave(dirtyPaths: string[], paths: string[]) {
    void projectFiles.saveFiles(dirtyPaths).then((results) => {
      // Cancel pressed while the save ran: the saves stand, the tabs stay.
      if (useIdeStore.getState().closeRequest === null) return
      const failed = dirtyPaths.filter((_, index) => !results[index])
      if (failed.length === 0) {
        closeFiles(paths)
        return
      }
      useIdeStore.getState().cancelClose()
      // A file held back for its errors has said so already, naming it.
      const unexplained = failed.filter((path) => !projectFiles.isHeldBack(path))
      if (unexplained.length === 0) return
      const names = unexplained.map(labels.name).join(', ')
      actionToast.error(
        `Couldn’t save ${names}, so ${unexplained.length === 1 ? 'its tab' : 'their tabs'} stayed open.`,
        {
          description: 'Your changes are still here.',
        },
      )
    })
  }

  function handleCloseDiscard(dirtyPaths: string[], paths: string[]) {
    for (const path of dirtyPaths) clearDraft(path)
    closeFiles(paths)
  }

  function handleReview(path?: string) {
    useIdeStore.getState().openReview(path)
  }

  return (
    <>
      <ConfirmDialog
        open={dialog === 'deleteFile'}
        onOpenChange={handleDialogOpenChange}
        title={`Delete ${dialogTarget ? labels.name(dialogTarget) : 'file'}?`}
        description="Imports from this file will need to be updated."
        confirmLabel="Delete"
        loading={projectFiles.busy}
        onConfirm={handleDelete}
      />
      <ConfirmDialog
        open={dialog === 'deleteFolder'}
        onOpenChange={handleDialogOpenChange}
        title={`Delete ${dialogTarget ? labels.name(dialogTarget) : 'folder'}?`}
        description={describeFolderDelete(dialogTarget, storedPaths)}
        confirmLabel="Delete"
        loading={projectFiles.busy}
        onConfirm={handleDeleteFolder}
      />
      <ConfirmDialog
        open={dialog === 'convertHandlers'}
        onOpenChange={handleDialogOpenChange}
        title="Convert to handler modules?"
        description={describeConversion(conversionPreview.data, conversionPreview.error)}
        confirmLabel="Convert"
        variant="warning"
        loading={projectFiles.busy || conversionPreview.isPending}
        onConfirm={handleConvert}
      />
      <RemoveNodeDialog onRemove={projectFiles.removeNode} />
      <CloseDirtyDialog
        saving={projectFiles.busy}
        onSave={handleCloseSave}
        onDiscard={handleCloseDiscard}
        onReview={handleReview}
      />
    </>
  )
}

interface Location {
  pathname: string
  search: unknown
}

/** The shape of the router's blocker resolver that this dialog uses. */
export type UnsavedBlocker =
  | { status: 'blocked'; current: Location; next: Location; proceed: () => void; reset: () => void }
  | {
      status: 'idle'
      current?: undefined
      next?: undefined
      proceed?: undefined
      reset?: undefined
    }

interface WorkspaceUnsavedDialogProps {
  /** The router's blocker for this workspace; it must live above the early returns. */
  blocker: UnsavedBlocker
  /** Files with unsaved text plus pending graph edits. */
  dirtyCount: number
  canEdit: boolean
  /** Review… needs somewhere to look, so it is offered only where the workspace is shown. */
  wideEnough: boolean
  saving: boolean
  saveAll: () => Promise<number>
}

/**
 * The question that stands between unsaved work and leaving. Also shown in the
 * narrow-window notice: the blocker still guards unsaved drafts there, and a
 * blocked navigation with no dialog is a dead end.
 */
export function WorkspaceUnsavedDialog({
  blocker,
  dirtyCount,
  canEdit,
  wideEnough,
  saving,
  saveAll,
}: WorkspaceUnsavedDialogProps) {
  // Opening the canvas is a switch, not a departure: the work stays, it just
  // needs saving first to be visible over there.
  const switchTarget =
    blocker.status === 'blocked'
      ? surfaceSwitchTarget({ current: blocker.current, next: blocker.next })
      : null
  const unsavedSentence =
    dirtyCount === 1 ? 'One change is unsaved.' : `${dirtyCount} changes are unsaved.`

  function handleBlockerCancel() {
    blocker.reset?.()
  }

  // Leaving without saving is a decision to drop the edits: forget the stored
  // copy too, or the next visit would "restore" what the dialog said was lost.
  function handleLeave() {
    discardAllGraphOps(useIdeStore.getState)
    useIdeStore.getState().replaceFileOps([])
    useIdeStore.getState().clearDrafts()
    blocker.proceed?.()
  }

  function handleSaveAndSwitch() {
    const pending = dirtyCount
    void saveAll().then((saved) => {
      // Every unsaved change is a real write, so a shortfall means one failed —
      // it has toasted why, and switching would hide both the error and the
      // file still holding the change.
      if (saved === pending) blocker.proceed?.()
      else blocker.reset?.()
    })
  }

  // Review… in the leave dialog: stay, and look at what would be lost.
  function handleReviewFromLeave() {
    blocker.reset?.()
    useIdeStore.getState().openReview()
  }

  return (
    <UnsavedChangesDialog
      open={blocker.status === 'blocked'}
      unsaved={unsavedSentence}
      switchTarget={switchTarget}
      canSave={canEdit}
      saving={saving}
      onCancel={handleBlockerCancel}
      onSaveAndGo={handleSaveAndSwitch}
      onDiscardAndGo={handleLeave}
      {...(wideEnough && canEdit && { onReview: handleReviewFromLeave })}
    />
  )
}
