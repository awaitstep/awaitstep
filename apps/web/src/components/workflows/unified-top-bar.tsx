import { useId, type ReactNode } from 'react'
import { useRouter } from '@tanstack/react-router'
import { ArrowLeft, History, Rocket, type LucideIcon } from 'lucide-react'
import { cn } from '../../lib/utils'
import type { DeployBadge } from '../../lib/workflows/deploy-badge'
import { RouterShellLink } from '../navigation/router-shell-link'
import { Button } from '../ui/button'
import { ViewSwitch, type EditorView } from './view-switch'
import { WorkflowTitle } from './workflow-title'

export type TopBarSurface = 'canvas' | 'code'

/** What the version slot beside the name says. */
export type TopBarVersion =
  | { kind: 'none' }
  | { kind: 'current'; version: number }
  /** Nothing saved on the canvas yet. */
  | { kind: 'blank' }
  /**
   * An older version is on screen; the badge leads back to the latest. The
   * number is missing when the version is older than the list the page loaded.
   */
  | { kind: 'viewing'; version?: number; onBackToLatest: () => void }

export interface TopBarToggle {
  /** The button's name ("Test workflow"); its tooltip is `title`. */
  label: string
  icon: LucideIcon
  pressed: boolean
  /** The tooltip: what pressing does, or why it is off. */
  title: string
  disabled?: boolean
  onClick: () => void
}

interface TopBarSave {
  /** "Save" on the canvas (a new version), "Save all" in Code (every unsaved file). */
  label: string
  saving: boolean
  disabled: boolean
  /** The tooltip; when disabled it is the reason, and is also read out as the button's description. */
  title: string
  onClick: () => void
}

export interface TopBarDeploy {
  onClick: () => void
  disabled?: boolean
  /** The tooltip; when disabled it is the reason, and is also read out as the button's description. */
  title: string
}

export interface UnifiedTopBarProps {
  surface: TopBarSurface
  name: string
  kind?: 'workflow' | 'script'
  /** Where the name leads (the Overview); plain text without one. */
  overviewHref?: string
  version: TopBarVersion
  deployBadge: (DeployBadge & { href: string }) | null
  /** Canvas | Code. Hidden for a workflow that has no row yet. */
  showViewSwitch?: boolean
  onSelectView: (view: EditorView) => void
  /** Why the other view can't be opened now. */
  viewOffReason?: string
  /** Controls enabled extensions add (`EditorExtensions`), before the save status. */
  extensions?: ReactNode
  /** Test workflow, in Code; the canvas floats its own. */
  test?: TopBarToggle
  /** Save state shown beside the Save button (saving, unsaved, error). */
  saveStatus?: ReactNode
  /** Why the viewer can't edit, when it is a permission rather than an old version. */
  accessBadge?: { label: string; title: string }
  /** Left out where there is nothing to save; what follows it keeps its place. */
  save?: TopBarSave
  /** The surface's Deploy action. Without one its slot stays empty so the actions do not shift. */
  deploy?: TopBarDeploy
}

/**
 * The one bar both editing surfaces wear: identity and status on the left,
 * the Canvas | Code switch in the middle, save status and Deploy on the right.
 * Both routes remount when you switch, so the zones sit on the same pixels and
 * the move reads as changing view rather than loading a page.
 *
 * Room is a grid of three columns: the name's column takes what is left and
 * truncates first, the switch sits in the middle, and the actions column is
 * never narrower than its content. While there is room on both sides the
 * switch is centred; when there is not it gives up centring rather than
 * overlap anything. Below that, words become icons by the bar's own width.
 */
export function UnifiedTopBar({
  surface,
  name,
  kind,
  overviewHref,
  version,
  deployBadge,
  showViewSwitch = true,
  onSelectView,
  viewOffReason,
  extensions,
  test,
  saveStatus,
  accessBadge,
  save,
  deploy,
}: UnifiedTopBarProps) {
  const router = useRouter()

  function handleBack() {
    if (router.history.canGoBack()) {
      router.history.back()
    } else {
      router.navigate({
        href: router.history.location.pathname.concat('/overview'),
        replace: true,
      })
    }
  }

  // The old version's badge is what matters there; the pills would crowd the name.
  const viewing = version.kind === 'viewing'

  return (
    <header
      data-surface={surface}
      className="@container relative z-20 h-14 shrink-0 border-b border-border bg-card"
    >
      <div className="grid h-full grid-cols-[minmax(2.5rem,1fr)_auto_minmax(max-content,1fr)] items-center gap-2 px-3 @[640px]:px-4">
        <div
          data-zone="identity"
          className="-m-1 flex min-w-0 items-center gap-1 overflow-hidden p-1 @[640px]:gap-2"
        >
          <Button
            variant="ghost"
            size="icon"
            className="h-8 w-8 shrink-0 text-muted-foreground hover:text-foreground"
            onClick={handleBack}
            aria-label="Back"
          >
            <ArrowLeft className="h-4 w-4" />
          </Button>
          <div className="hidden h-5 w-px shrink-0 bg-muted/70 @[640px]:block" />
          <WorkflowTitle
            name={name}
            kind={kind}
            version={version.kind === 'current' ? version.version : undefined}
            href={overviewHref}
          >
            <VersionBadge version={version} />
            {deployBadge && !viewing && (
              <RouterShellLink
                href={deployBadge.href}
                title={deployBadge.label}
                aria-label={deployBadge.label}
                className={cn(
                  'inline-flex shrink-0 items-center whitespace-nowrap rounded px-1.5 py-1.5 text-xs font-medium transition-colors @[940px]:py-0.5',
                  deployBadge.tone === 'warning'
                    ? 'bg-status-warning/10 text-status-warning hover:bg-status-warning/20'
                    : 'bg-status-success/10 text-status-success hover:bg-status-success/20',
                )}
              >
                {/* Where the words don't fit, a dot in the same colour; its name says the rest. */}
                <span
                  aria-hidden="true"
                  className="size-1.5 rounded-full bg-current @[940px]:hidden"
                />
                <span className="hidden @[940px]:inline">{deployBadge.label}</span>
              </RouterShellLink>
            )}
          </WorkflowTitle>
        </div>

        <div data-zone="switch" className="flex justify-center">
          {showViewSwitch && (
            <ViewSwitch current={surface} onSelect={onSelectView} offReason={viewOffReason} />
          )}
        </div>

        <div
          data-zone="actions"
          className="flex items-center justify-end justify-self-end gap-1 @[640px]:gap-1.5"
        >
          {accessBadge && (
            <span
              title={accessBadge.title}
              className="shrink-0 rounded bg-muted/70 px-2 py-1 text-xs font-medium text-muted-foreground"
            >
              {accessBadge.label}
            </span>
          )}
          {extensions}
          {saveStatus}
          {save && <SaveButton save={save} />}
          {test && <TestButton test={test} />}
          <div
            data-zone="deploy"
            className={cn(
              'justify-end',
              deploy
                ? 'flex w-9 shrink-0 @[800px]:w-[5.5rem]'
                : 'hidden w-[5.5rem] shrink-0 @[1040px]:flex',
            )}
          >
            {deploy && <DeployButton deploy={deploy} />}
          </div>
        </div>
      </div>
    </header>
  )
}

function VersionBadge({ version }: { version: TopBarVersion }) {
  if (version.kind === 'blank') {
    return (
      <span className="shrink-0 whitespace-nowrap rounded bg-muted/60 px-1.5 py-0.5 text-xs font-medium text-muted-foreground">
        No version yet
      </span>
    )
  }
  if (version.kind !== 'viewing') return null
  const known = version.version !== undefined
  return (
    <button
      type="button"
      onClick={version.onBackToLatest}
      aria-label={
        known
          ? `Viewing v${version.version}, back to latest`
          : 'Viewing an older version, back to latest'
      }
      title="You’re viewing an older version. Open the latest."
      className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded bg-status-warning/10 px-1.5 py-0.5 text-xs font-medium text-status-warning transition-colors hover:bg-status-warning/20"
    >
      <History className="h-3 w-3" />
      <span className="hidden @[880px]:inline">
        {known ? `v${version.version}` : 'Older version'} · back to latest
      </span>
      <span className="@[880px]:hidden">{known ? `v${version.version}` : 'Older'} · latest</span>
    </button>
  )
}

/**
 * Not the `disabled` attribute: it takes the button out of the Tab order and
 * hides its tooltip, so a keyboard or screen-reader user could never learn why
 * Save or Deploy is off. The button stays focusable, refuses the click, and
 * its reason is its description.
 */
function SoftDisabled({
  disabled,
  reason,
  children,
}: {
  disabled: boolean
  reason: string
  children: (props: { 'aria-disabled'?: true; 'aria-describedby'?: string }) => ReactNode
}) {
  const reasonId = useId()
  return (
    <>
      {children(disabled ? { 'aria-disabled': true, 'aria-describedby': reasonId } : {})}
      {disabled && (
        <span id={reasonId} className="sr-only">
          {reason}
        </span>
      )}
    </>
  )
}

function TestButton({ test }: { test: TopBarToggle }) {
  const off = !!test.disabled
  const Icon = test.icon
  function handleClick() {
    if (!off) test.onClick()
  }
  return (
    <SoftDisabled disabled={off} reason={test.title}>
      {(aria) => (
        <Button
          variant="outline"
          size="sm"
          className={cn(
            'h-8 gap-1.5 px-2.5 text-xs aria-pressed:bg-muted',
            off && 'cursor-not-allowed text-muted-foreground hover:bg-transparent',
          )}
          onClick={handleClick}
          title={test.title}
          aria-label={test.label}
          aria-pressed={test.pressed || undefined}
          {...aria}
        >
          <Icon className="size-3.5" />
          <span className="hidden @[1040px]:inline">{test.label}</span>
        </Button>
      )}
    </SoftDisabled>
  )
}

/** Save as a word, in the bar beside its status. */
function SaveButton({ save }: { save: TopBarSave }) {
  const off = save.disabled || save.saving
  function handleClick() {
    if (!off) save.onClick()
  }
  return (
    <SoftDisabled disabled={off} reason={save.title}>
      {(aria) => (
        <Button
          variant="outline"
          size="sm"
          className={cn(
            'h-8 px-3 text-xs',
            off && 'cursor-not-allowed text-muted-foreground hover:bg-transparent',
          )}
          onClick={handleClick}
          title={save.title}
          aria-busy={save.saving || undefined}
          {...aria}
        >
          {save.saving ? 'Saving…' : save.label}
        </Button>
      )}
    </SoftDisabled>
  )
}

function DeployButton({ deploy }: { deploy: TopBarDeploy }) {
  const off = !!deploy.disabled
  function handleClick() {
    if (!off) deploy.onClick()
  }
  return (
    <SoftDisabled disabled={off} reason={deploy.title}>
      {(aria) => (
        <Button
          size="sm"
          className={cn(
            'h-8 w-full gap-1.5 px-2.5',
            off && 'cursor-not-allowed aria-disabled:opacity-50 aria-disabled:hover:bg-primary',
          )}
          onClick={handleClick}
          title={deploy.title}
          aria-label="Deploy"
          {...aria}
        >
          <Rocket className="h-3.5 w-3.5" />
          <span className="hidden text-xs @[800px]:inline">Deploy</span>
        </Button>
      )}
    </SoftDisabled>
  )
}
