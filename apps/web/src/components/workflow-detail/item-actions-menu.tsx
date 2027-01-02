import { useRef, useState } from 'react'
import {
  ArrowRightLeft,
  CaseLower,
  Copy,
  Download,
  EyeOff,
  FileKey,
  Lock,
  MoreHorizontal,
  Trash2,
  Unlock,
} from 'lucide-react'
import type { ItemHead, NameSwitchDone } from '@awaitstep/ir'
import type { WorkspaceSlugs } from '../../lib/dashboard-paths'
import { useWorkflowActions } from '../dashboard/use-workflow-actions'
import { useWorkspaceScope } from '../workspaces/use-workspace-scope'
import { Button } from '../ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '../ui/dropdown-menu'
import { MoveItemDialog } from './edit-item-dialogs'
import { DeleteItemDialog, TakeDownDialog } from './remove-item-dialogs'
import { useLockDeployed } from './use-lock-deployed'
import { useEditorAccess } from '../../contexts/editor-scope-context'
import { EnvVarsDialog } from '../workflows/env-vars-dialog'
import { NameSwitchDialog } from '../name-switch/name-switch-dialog'
import { useNameSwitchOffer } from '../../data/dashboard/name-switch'
import { canSwitch, switchedLine } from '../../lib/workflows/name-switch'
import { actionToast } from '../../lib/action-toast'

type OpenDialog = 'env' | 'move' | 'takedown' | 'delete' | 'names' | null

interface ItemActionsMenuProps {
  slugs: WorkspaceSlugs
  head: ItemHead
}

/**
 * ⋯ on a workflow or function's page (boards `WorkflowActions`, `FunctionDetail`):
 * Environment variables · Duplicate · Move · Lock · Export IR, then Take down
 * and Delete. Variables open read-only for those who can't edit them. The name and
 * description are edited in place in the header. Each write needs the right the
 * API checks for it; a Viewer keeps Export, and the menu says why the rest are off.
 */
export function ItemActionsMenu({ slugs, head }: ItemActionsMenuProps) {
  const [dialog, setDialog] = useState<OpenDialog>(null)
  const trigger = useRef<HTMLButtonElement>(null)
  const actions = useWorkflowActions(head)
  // The newest live version's lock.
  const lock = useLockDeployed(head.id, head.live?.versionId ?? undefined)
  const isFunction = head.kind === 'script'
  const hasVersion = !!head.currentVersionId
  const deployed = head.live !== null
  const locked = head.live?.locked ?? false
  const word = isFunction ? 'function' : 'workflow'
  const { canEdit, canDeploy, canMove, reason } = useEditorAccess()
  // Whether it still has older names in code is read as the pointer or focus reaches
  // the menu's button, never with the page: the entry is there when the menu opens.
  const [menuNear, setMenuNear] = useState(false)
  const nameOffer = useNameSwitchOffer(slugs, head.id, menuNear && canEdit && hasVersion)
  // The scope the page already holds: no request of its own.
  const canForget = useWorkspaceScope(slugs)?.project.viewerCan.manageSettings.allowed ?? false

  function close() {
    setDialog(null)
  }

  function handleEnvVars() {
    setDialog('env')
  }

  function handleEnvOpenChange(open: boolean) {
    if (!open) close()
  }

  function focusTrigger() {
    trigger.current?.focus()
  }

  function handleMove() {
    setDialog('move')
  }

  function handleTakeDown() {
    actions.takedown.reset()
    setDialog('takedown')
  }

  function handleDelete() {
    actions.remove.reset()
    setDialog('delete')
  }

  function handleDuplicate() {
    actions.duplicate.mutate()
  }

  function handleExport() {
    actions.exportIr.mutate()
  }

  function handleMenuNear() {
    setMenuNear(true)
  }

  function handleSwitchNames() {
    setDialog('names')
  }

  function handleNamesOpenChange(open: boolean) {
    if (!open) close()
  }

  function handleNamesSwitched(done: NameSwitchDone) {
    actionToast.success(switchedLine(done))
  }

  function handleToggleLock() {
    lock.mutate(!locked)
  }

  return (
    <>
      <DropdownMenu onOpenChange={handleMenuNear}>
        <DropdownMenuTrigger ref={trigger} asChild>
          <Button
            type="button"
            onPointerEnter={handleMenuNear}
            onFocus={handleMenuNear}
            variant="outline"
            size="icon"
            className="size-8"
            aria-label="More actions"
          >
            <MoreHorizontal aria-hidden="true" className="size-4" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent
          align="end"
          aria-label={`${isFunction ? 'Function' : 'Workflow'} actions`}
        >
          {reason && (
            <>
              <p className="max-w-[240px] px-2.5 py-1.5 text-xs text-muted-foreground">{reason}</p>
              <DropdownMenuSeparator />
            </>
          )}
          <DropdownMenuItem onSelect={handleEnvVars}>
            <FileKey size={14} /> Environment variables…
          </DropdownMenuItem>
          <DropdownMenuItem
            onSelect={handleDuplicate}
            disabled={!canEdit || actions.duplicate.isPending || !hasVersion}
          >
            <Copy size={14} /> Duplicate
          </DropdownMenuItem>
          <DropdownMenuItem onSelect={handleMove} disabled={!canMove}>
            <ArrowRightLeft size={14} /> Move to workspace
            {/* An Editor gets no reason line: say why this one is off. */}
            {canEdit && !canMove && (
              <span className="ml-auto text-xs text-muted-foreground">Admins only</span>
            )}
          </DropdownMenuItem>
          {/* The newest live version's lock: nothing replaces it where it runs. */}
          <DropdownMenuItem
            onSelect={handleToggleLock}
            disabled={!canEdit || !deployed || lock.isPending}
          >
            {locked ? <Unlock size={14} /> : <Lock size={14} />}
            {locked ? 'Unlock' : 'Lock'}
          </DropdownMenuItem>
          {canSwitch(nameOffer.data) && (
            <DropdownMenuItem onSelect={handleSwitchNames}>
              <CaseLower size={14} /> Switch to lowercase names…
            </DropdownMenuItem>
          )}
          <DropdownMenuItem
            onSelect={handleExport}
            disabled={actions.exportIr.isPending || !hasVersion}
          >
            <Download size={14} /> Export IR
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          {deployed && (
            <DropdownMenuItem
              className="text-status-warning focus:text-status-warning"
              onSelect={handleTakeDown}
              disabled={!canDeploy}
            >
              <EyeOff size={14} /> Take down
            </DropdownMenuItem>
          )}
          <DropdownMenuItem
            className="text-destructive focus:text-destructive"
            onSelect={handleDelete}
            disabled={!canEdit}
          >
            <Trash2 size={14} /> Delete
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>

      <EnvVarsDialog
        workflowId={head.id}
        open={dialog === 'env'}
        onOpenChange={handleEnvOpenChange}
        returnFocus={focusTrigger}
      />
      <NameSwitchDialog
        workflowId={head.id}
        open={dialog === 'names'}
        onOpenChange={handleNamesOpenChange}
        onSwitched={handleNamesSwitched}
      />
      {dialog === 'move' && (
        <MoveItemDialog workflow={head} slugs={slugs} word={word} onClose={close} />
      )}
      {dialog === 'takedown' && (
        <TakeDownDialog
          item={head}
          takedown={actions.takedown}
          canForget={canForget}
          onClose={close}
        />
      )}
      {dialog === 'delete' && (
        <DeleteItemDialog item={head} remove={actions.remove} onClose={close} />
      )}
    </>
  )
}
