import { useId, useRef, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { useRouter } from '@tanstack/react-router'
import { ArrowLeft, History, Rocket, type LucideIcon } from 'lucide-react'
import { cn } from '../../lib/utils'
import type { DeployBadge } from '../../lib/workflows/deploy-badge'
import { RouterShellLink, useGoTo } from '../navigation/router-shell-link'
import { Button } from '../ui/button'
import { EditorActionBar } from './editor-action-bar'
import type { TopBarMenuItem, TopBarStatusEntry } from './top-bar-menu'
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
  id: string
  /** The button's name ("Start test run"); its tooltip is `title`. */
  label: string
  icon: LucideIcon
  pressed: boolean
  /** The tooltip: what pressing does, or why it is off. */
  title: string
  disabled?: boolean
  onClick: () => void
}

export interface TopBarSave {
  /** "Save" on the canvas (a new version), "Save all" in Code (every unsaved file). */
  label: string
  /** Unsaved items to show beside the label. */
  count?: number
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
  nodeCount: number
  deployBadge: (DeployBadge & { href: string }) | null
  /** Canvas | Code. Hidden for a workflow that has no row yet. */
  showViewSwitch?: boolean
  onSelectView: (view: EditorView) => void
  /** The floating bar's toggles (Test run). */
  toggles: TopBarToggle[]
  /** The floating bar's controls between the toggles and Save (the canvas's undo and redo). */
  history?: ReactNode
  /** Controls enabled extensions add (`EditorExtensions`), before the save status. */
  extensions?: ReactNode
  /** Save state shown beside the Save button (saving, unsaved, error). */
  saveStatus?: ReactNode
  /** Why the viewer can't edit, when it is a permission rather than an old version. */
  accessBadge?: { label: string; title: string }
  save: TopBarSave
  /** The surface's Deploy action. Without one its slot stays empty so the actions do not shift. */
  deploy?: TopBarDeploy
  menu: TopBarMenuItem[][]
  /**
   * Where the floating action bar (toggles, history, Save, ⋮) is drawn: a slot
   * at the bottom centre of the canvas or editor. Nothing floats until it exists.
   */
  actionBarSlot: HTMLElement | null
}

/**
 * The one bar both editing surfaces wear: identity and status on the left,
 * the Canvas | Code switch in the middle, save status and Deploy on the right.
 * Both routes remount when you switch, so the zones sit on the same pixels and
 * the move reads as changing view rather than loading a page. The editing
 * actions (toggles, history, Save, ⋮) float over the canvas or editor in
 * `EditorActionBar`, drawn into `actionBarSlot`.
 *
 * Room is a grid of three columns: the name's column takes what is left and
 * truncates first, the switch sits in the middle, and the actions column is
 * never narrower than its content. While there is room on both sides the
 * switch is centred; when there is not it gives up centring rather than
 * overlap anything. Below that, things collapse by the bar's own width (see
 * `BAR_TIERS`): words become icons, then badges move into ⋮.
 */
export function UnifiedTopBar({
  surface,
  name,
  kind,
  overviewHref,
  version,
  nodeCount,
  deployBadge,
  showViewSwitch = true,
  onSelectView,
  toggles,
  history,
  extensions,
  saveStatus,
  accessBadge,
  save,
  deploy,
  menu,
  actionBarSlot,
}: UnifiedTopBarProps) {
  const router = useRouter()
  const follow = useGoTo()
  const barRef = useRef<HTMLElement>(null)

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
  const nodeLabel = `${nodeCount} node${nodeCount === 1 ? '' : 's'}`
  const status: TopBarStatusEntry[] = [
    ...(accessBadge
      ? [{ id: 'access', collapsedKey: 'access' as const, label: accessBadge.label }]
      : []),
    ...(nodeCount > 0
      ? [
          {
            id: 'nodes',
            collapsedKey: (viewing ? 'always' : 'nodeCount') as 'nodeCount' | 'always',
            label: nodeLabel,
          },
        ]
      : []),
    ...(deployBadge
      ? [
          {
            id: 'deploy-state',
            collapsedKey: (viewing ? 'always' : 'deployPill') as 'deployPill' | 'always',
            label: deployBadge.label,
            href: deployBadge.href,
          },
        ]
      : []),
  ]

  return (
    <header
      ref={barRef}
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
            {nodeCount > 0 && !viewing && (
              <span className="hidden shrink-0 rounded bg-primary-ink/10 px-1.5 py-0.5 text-xs font-medium text-primary-ink @[880px]:inline-flex">
                {nodeLabel}
              </span>
            )}
            {deployBadge && !viewing && (
              <RouterShellLink
                href={deployBadge.href}
                className={cn(
                  'hidden shrink-0 whitespace-nowrap rounded px-1.5 py-0.5 text-xs font-medium transition-colors @[1240px]:inline-block',
                  deployBadge.tone === 'warning'
                    ? 'bg-status-warning/10 text-status-warning hover:bg-status-warning/20'
                    : 'bg-status-success/10 text-status-success hover:bg-status-success/20',
                )}
              >
                {deployBadge.label}
              </RouterShellLink>
            )}
          </WorkflowTitle>
        </div>

        <div data-zone="switch" className="flex justify-center">
          {showViewSwitch && <ViewSwitch current={surface} onSelect={onSelectView} />}
        </div>

        <div
          data-zone="actions"
          className="flex items-center justify-end justify-self-end gap-1 @[640px]:gap-1.5"
        >
          {accessBadge && (
            <span
              title={accessBadge.title}
              className="hidden shrink-0 rounded bg-muted/70 px-2 py-1 text-xs font-medium text-muted-foreground @[800px]:inline"
            >
              {accessBadge.label}
            </span>
          )}
          {extensions}
          {saveStatus}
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
      {actionBarSlot &&
        createPortal(
          <EditorActionBar
            toggles={toggles}
            history={history}
            save={save}
            menu={menu}
            status={status}
            barRef={barRef}
            onFollow={follow}
          />,
          actionBarSlot,
        )}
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
