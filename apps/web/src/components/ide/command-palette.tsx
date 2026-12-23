import { useMemo, useState } from 'react'
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from 'cmdk'
import { useShallow } from 'zustand/react/shallow'
import {
  COMMAND_GROUP_LABELS,
  buildIdeCommands,
  type IdeCommand,
  type IdeCommandActions,
  type IdeCommandGroup,
} from '../../lib/ide/commands'
import { IDE_SHORTCUTS, formatShortcut } from '../../lib/ide/shortcuts'
import { isMacPlatform } from '../../lib/platform'
import { useIdeLayoutStore } from '../../stores/ide-layout-store'
import { useIdeStore } from '../../stores/ide-store'
import { KeyCaps } from '../shortcuts/shortcuts-sheet'
import {
  SPOTLIGHT_GROUP_CLASS,
  SPOTLIGHT_INPUT_CLASS,
  SPOTLIGHT_ITEM_CLASS,
  SPOTLIGHT_ROW_CLASS,
  SpotlightDialog,
  SpotlightResults,
  SpotlightSearchRow,
} from '../ui/spotlight'
import { cn } from '../../lib/utils'

interface CommandPaletteProps {
  actions: IdeCommandActions
  canEdit: boolean
  /** Why edits are refused right now, for the commands that need it. */
  editBlockedReason: string | null
  /** The step whose source is the active file, or null. */
  activeStepId: string | null
  activeIsStoredFile: boolean
  activeIsHandlersFile: boolean
  activeDirty: boolean
  activeMovedOnServer: boolean
  dirtyCount: number
  runBlockedReason: string | null
  runLabel: string
  runEnabled: boolean
  canStartSession: boolean
  canStopSession: boolean
  canTriggerSession: boolean
}

const GROUP_ORDER: IdeCommandGroup[] = ['file', 'navigate', 'view', 'run']

export function CommandPalette({
  actions,
  canEdit,
  editBlockedReason,
  activeStepId,
  activeIsStoredFile,
  activeIsHandlersFile,
  activeDirty,
  activeMovedOnServer,
  dirtyCount,
  runBlockedReason,
  runLabel,
  runEnabled,
  canStartSession,
  canStopSession,
  canTriggerSession,
}: CommandPaletteProps) {
  const { open, closeDialog, hasActiveFile, openCount, selectedNodeId } = useIdeStore(
    useShallow((s) => ({
      selectedNodeId: s.selectedNodeId,
      open: s.dialog === 'palette',
      closeDialog: s.closeDialog,
      hasActiveFile: s.activePath !== null,
      openCount: s.openPaths.length,
    })),
  )
  const { explorerOpen, dockOpen, previewOpen } = useIdeLayoutStore(
    useShallow((s) => ({
      explorerOpen: s.explorerOpen,
      dockOpen: s.dockOpen,
      previewOpen: s.previewOpen,
    })),
  )
  const isMac = isMacPlatform()
  const [query, setQuery] = useState('')
  // What can be run now; one that can't is found by its name, and says so.
  const searching = query.trim() !== ''

  const groups = useMemo(() => {
    const commands = buildIdeCommands({
      hasActiveFile,
      activeIsStoredFile,
      activeIsHandlersFile,
      activeDirty,
      activeMovedOnServer,
      dirtyCount,
      openCount,
      canEdit,
      editBlockedReason,
      activeStepId,
      selectedNodeId,
      explorerOpen,
      dockOpen,
      previewOpen,
      runBlockedReason,
      runLabel,
      runEnabled,
      canStartSession,
      canStopSession,
      canTriggerSession,
      actions,
    })
    return GROUP_ORDER.map((group) => ({
      group,
      commands: commands.filter((c) => c.group === group),
    }))
  }, [
    hasActiveFile,
    activeIsStoredFile,
    activeIsHandlersFile,
    activeDirty,
    activeMovedOnServer,
    dirtyCount,
    openCount,
    canEdit,
    editBlockedReason,
    activeStepId,
    selectedNodeId,
    explorerOpen,
    dockOpen,
    previewOpen,
    runBlockedReason,
    runLabel,
    runEnabled,
    canStartSession,
    canStopSession,
    canTriggerSession,
    actions,
  ])

  function handleOpenChange(next: boolean) {
    if (next) return
    closeDialog()
    setQuery('')
  }

  // Close first: commands that open another dialog (Go to File…) must not be
  // undone by this dialog's own close.
  function handleSelect(command: IdeCommand) {
    handleOpenChange(false)
    command.run()
  }

  // Radix returns focus to where it was before the palette opened, which
  // would undo a command that moved it on purpose (Search in Files…). When
  // something already has the keyboard, leave it there.
  function handleCloseAutoFocus(event: Event) {
    const focused = document.activeElement
    if (focused && focused !== document.body) event.preventDefault()
  }

  return (
    <SpotlightDialog
      open={open}
      onOpenChange={handleOpenChange}
      onCloseAutoFocus={handleCloseAutoFocus}
      title="Command palette"
      className="rounded-md"
    >
      <Command loop className="flex flex-col">
        <SpotlightSearchRow>
          <CommandInput
            autoFocus
            value={query}
            onValueChange={setQuery}
            placeholder="Run a command"
            className={SPOTLIGHT_INPUT_CLASS}
          />
        </SpotlightSearchRow>
        <CommandList>
          <SpotlightResults>
            <CommandEmpty className="px-3 py-10 text-center text-sm text-muted-foreground">
              No matching commands
            </CommandEmpty>
            {groups.map(({ group, commands }) => (
              <CommandGroup
                key={group}
                heading={COMMAND_GROUP_LABELS[group]}
                className={SPOTLIGHT_GROUP_CLASS}
              >
                {commands
                  .filter((command) => searching || command.enabled)
                  .map((command) => (
                    <PaletteItem
                      key={command.id}
                      command={command}
                      shortcut={
                        command.shortcut
                          ? formatShortcut(IDE_SHORTCUTS[command.shortcut], isMac)
                          : undefined
                      }
                      onSelect={handleSelect}
                    />
                  ))}
              </CommandGroup>
            ))}
          </SpotlightResults>
        </CommandList>
      </Command>
    </SpotlightDialog>
  )
}

function PaletteItem({
  command,
  shortcut,
  onSelect,
}: {
  command: IdeCommand
  shortcut: string | undefined
  onSelect: (command: IdeCommand) => void
}) {
  function handleSelect() {
    onSelect(command)
  }

  return (
    <CommandItem
      value={`${command.id} ${command.label}`}
      disabled={!command.enabled}
      onSelect={handleSelect}
      className={cn(
        SPOTLIGHT_ROW_CLASS,
        SPOTLIGHT_ITEM_CLASS,
        'rounded-md data-[disabled=true]:cursor-default data-[disabled=true]:text-muted-foreground',
      )}
    >
      <span className="shrink-0">{command.label}</span>
      {command.enabled ? (
        shortcut && <KeyCaps presses={[shortcut]} />
      ) : (
        <span className="truncate text-xs">
          {command.disabledReason ?? 'Not available right now'}
        </span>
      )}
    </CommandItem>
  )
}
