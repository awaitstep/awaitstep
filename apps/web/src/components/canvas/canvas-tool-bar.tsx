import { FileKey, LayoutTemplate, Plus, Sparkles } from 'lucide-react'
import { IDE_SHORTCUTS, formatShortcut } from '../../lib/ide/shortcuts'
import { useIdeShortcuts, type IdeShortcutListing } from '../../hooks/use-ide-shortcuts'
import { useInspectorToggle } from '../../hooks/use-inspector-toggle'
import { isMacPlatform } from '../../lib/platform'
import { cn } from '../../lib/utils'
import { useCanvasLayoutStore } from '../../stores/canvas-layout-store'
import { Separator } from '../ui/separator'
import { TooltipProvider } from '../ui/tooltip'
import { BindingsPanel } from './bindings-panel'
import { CanvasToolButton } from './canvas-tool-button'

/** The canvas's IDE chords, as the shortcuts sheet words them. */
const CANVAS_SHORTCUT_LISTING: IdeShortcutListing = {
  heading: 'Canvas',
  labels: {
    toggleExplorer: 'Show or hide the nodes',
    toggleDock: 'Show or hide the inspector',
  },
}

interface CanvasToolBarProps {
  /** Nothing is stored yet: no variables to show. */
  isNew: boolean
  readOnly: boolean
  /** The Assistant is changing the workflow: the tools wait. */
  building: boolean
  assistantOpen: boolean
  /** Set where there is a chat to open. */
  onToggleAssistant?: () => void
  /** Offered only while the workflow has nothing saved (`offersTemplates`). */
  onOpenTemplatePicker?: () => void
}

/** The labelled tools at the canvas's right edge: what the workflow is built from. */
export function CanvasToolBar({
  isNew,
  readOnly,
  building,
  assistantOpen,
  onToggleAssistant,
  onOpenTemplatePicker,
}: CanvasToolBarProps) {
  const openTool = useCanvasLayoutStore((s) => s.openTool)
  const toggleTool = useCanvasLayoutStore((s) => s.toggleTool)
  const closeToolLists = useCanvasLayoutStore((s) => s.closeToolLists)
  const { toggle: handleToggleInspector } = useInspectorToggle()
  const variablesEdited = useCanvasLayoutStore((s) => s.variablesEdited)
  const testRunOpen = useCanvasLayoutStore((s) => s.testRunOpen)
  const isMac = isMacPlatform()

  function handleTogglePalette() {
    toggleTool('add-step')
  }

  function handleOpenTemplates() {
    closeToolLists()
    onOpenTemplatePicker?.()
  }

  function handleToggleVariables() {
    toggleTool('variables')
  }

  // The same chords the Code surface uses for its side bar and panel.
  useIdeShortcuts(
    {
      toggleExplorer: readOnly || building ? undefined : handleTogglePalette,
      toggleDock: handleToggleInspector,
      envVars: isNew || building ? undefined : handleToggleVariables,
    },
    CANVAS_SHORTCUT_LISTING,
  )

  return (
    <TooltipProvider delayDuration={300}>
      <div
        role="toolbar"
        aria-label="Canvas tools"
        aria-orientation="vertical"
        className={cn(
          'flex w-[68px] flex-col items-center gap-0.5 rounded-[10px] border border-border bg-card/95 p-[3px] shadow-lg backdrop-blur-sm',
          // The test panel takes the lower part of a short window: two columns still fit.
          testRunOpen &&
            '[@media(max-height:820px)]:grid [@media(max-height:820px)]:w-[130px] [@media(max-height:820px)]:grid-cols-2',
        )}
      >
        {!readOnly && (
          <CanvasToolButton
            id="add-step"
            icon={<Plus />}
            label="Add node"
            tooltip="Add a node (A)"
            pressed={openTool === 'add-step'}
            off={building}
            onClick={handleTogglePalette}
          />
        )}
        {!readOnly && onOpenTemplatePicker && (
          <CanvasToolButton
            id="templates"
            icon={<LayoutTemplate />}
            label="Templates"
            off={building}
            onClick={handleOpenTemplates}
          />
        )}
        <CanvasToolButton
          id="variables"
          icon={<FileKey />}
          label="Variables"
          tooltip={
            isNew
              ? 'Save the workflow first'
              : `Environment variables (${formatShortcut(IDE_SHORTCUTS.envVars, isMac)})`
          }
          pressed={openTool === 'variables'}
          unsaved={variablesEdited}
          off={isNew || building}
          onClick={handleToggleVariables}
        />
        <BindingsPanel off={building} />
        {onToggleAssistant && (
          <>
            <Separator className="my-1 w-11" />
            <CanvasToolButton
              id="assistant"
              icon={<Sparkles />}
              label="Assistant"
              pressed={assistantOpen}
              onClick={onToggleAssistant}
            />
          </>
        )}
      </div>
    </TooltipProvider>
  )
}
