import { ArrowLeft, Maximize2 } from 'lucide-react'
import { Badge } from '../ui/badge'
import { Button } from '../ui/button'
import { Tooltip, TooltipContent, TooltipTrigger } from '../ui/tooltip'
import { SaveStatusIndicator } from '../canvas/save-status-indicator'
import { FUNCTION_BADGE_TITLE } from '../workflows/function-copy'
import { LocalCopyBadge } from './local-copy-badge'
import { LocalLogo } from './local-logo'

interface LocalTopBarProps {
  name: string
  /** A function or a workflow; unknown while the files can't be read. */
  kind?: 'workflow' | 'script'
  path: string
  /** Missing when there is one workflow to show: nothing to go back to. */
  onBack?: () => void
  onFullScreen: () => void
  save: LocalSave
}

/** Where the moved nodes stand with saving, as the bar shows it. */
export interface LocalSave {
  dirty: boolean
  saving: boolean
  savedAt: Date | null
  error: string | null
  /** With moves waiting: `stopped` while the CLI is, a file's name while it can't be read, else null. */
  blocked: string | null
  /** A file that changed on disk while the page held edits to its node; null when none did. */
  changedFile: string | null
  onReload: () => void
  onSave: () => void
}

const SHORTCUT =
  typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform) ? '⌘S' : 'Ctrl+S'

/** Why Save can or can't be pressed. */
function saveTip({ dirty, blocked, changedFile }: LocalSave): string {
  if (!dirty) return 'No changes to save'
  if (changedFile) return `${changedFile} changed on disk. Reload to continue.`
  if (blocked === 'stopped') return 'Start the CLI again to save'
  if (blocked) return `Fix ${blocked} to save`
  return `Save to your files (${SHORTCUT})`
}

/** The one bar above the local canvas: which workflow this is, and that it is the local copy. */
export function LocalTopBar({ name, kind, path, onBack, onFullScreen, save }: LocalTopBarProps) {
  const off = !save.dirty || save.blocked !== null || save.saving || save.changedFile !== null
  return (
    <header className="@container flex h-14 shrink-0 items-center gap-3 border-b border-border bg-card px-4">
      {onBack ? (
        <Button
          type="button"
          variant="ghost"
          size="icon"
          onClick={onBack}
          aria-label="All workflows"
          title="All workflows"
          className="size-8"
        >
          <ArrowLeft className="size-4" aria-hidden="true" />
        </Button>
      ) : (
        <LocalLogo />
      )}
      <h1 className="min-w-0 truncate text-sm font-semibold text-foreground">{name || path}</h1>
      {kind && (
        <Badge
          variant="outline"
          className="shrink-0"
          title={kind === 'script' ? FUNCTION_BADGE_TITLE : undefined}
        >
          {kind === 'script' ? 'Function' : 'Workflow'}
        </Badge>
      )}
      <span className="min-w-0 flex-1 truncate font-mono text-2xs text-muted-foreground">
        {path}
      </span>
      <LocalCopyBadge />
      <Button
        type="button"
        variant="ghost"
        size="icon"
        onClick={onFullScreen}
        aria-label="Full screen"
        title="Full screen"
        className="size-8"
      >
        <Maximize2 className="size-4" aria-hidden="true" />
      </Button>
      {save.changedFile ? (
        <>
          <span className="text-xs text-status-warning">Changed in your files</span>
          <Button type="button" size="sm" variant="outline" onClick={save.onReload}>
            Reload
          </Button>
        </>
      ) : (
        <SaveStatusIndicator
          isDirty={save.dirty}
          isSaving={save.saving}
          lastSavedAt={save.savedAt}
          saveError={save.error}
        />
      )}
      <Tooltip>
        <TooltipTrigger asChild>
          {/* The wrapper takes the pointer for a button that is off, so its reason still shows. */}
          <span tabIndex={off ? 0 : undefined}>
            <Button
              type="button"
              size="sm"
              variant={save.dirty ? 'default' : 'outline'}
              disabled={off}
              onClick={save.onSave}
            >
              {save.saving ? 'Saving…' : 'Save'}
            </Button>
          </span>
        </TooltipTrigger>
        <TooltipContent>{saveTip(save)}</TooltipContent>
      </Tooltip>
    </header>
  )
}
