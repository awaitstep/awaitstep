import { IDE_SHORTCUTS, formatShortcut, type IdeShortcutId } from '../../lib/ide/shortcuts'
import { isMacPlatform } from '../../lib/platform'
import { deployBadge as buildDeployBadge, type DeployBadge } from '../../lib/workflows/deploy-badge'
import { useSwitchView } from '../../hooks/use-switch-view'
import { Button } from '../ui/button'
import { UnifiedTopBar, type TopBarToggle, type TopBarVersion } from '../workflows/unified-top-bar'
import type { EditorView } from '../workflows/view-switch'
import { useWorkflowLinks } from '../../lib/workflows/detail-links'
import { readOnlyReason } from '../../lib/workflows/read-only-reason'
import { DECIDE_FIRST, TESTING_REASON } from '../../lib/assistant/lay-proposal'
import { ReviewLink } from '../assistant/review-link'
import { EditorExtensions } from '../../extensions/editor-extensions'

interface IdeHeaderProps {
  workflowId: string
  workflowName: string
  kind?: 'workflow' | 'script'
  /** The version whose source is loaded (not necessarily the latest). */
  version?: number
  /** Set when `?version=` points at an older version than the current one. */
  historicalVersion?: number
  /** Carried across so the canvas opens the same version being read here. */
  versionParam?: string
  /** What is deployed, if anything; the same pill the canvas shows. */
  deployState: Parameters<typeof buildDeployBadge>[0]
  /** Files with unsaved changes; Save all shows while there are some. */
  dirtyCount: number
  canEdit: boolean
  /** Steppy tests the workflow: the view stays until that ends. */
  testing: boolean
  /** Steppy's changes show over the workflow: they are decided before anything is edited. */
  reviewing?: boolean
  /** Changes of Steppy wait; opens the chat they wait in. */
  toReview?: { onOpen: (() => void) | null }
  /** The viewer's role can't edit (a Viewer); the reason is theirs to read. */
  viewOnlyReason?: string
  saving: boolean
  /** Test workflow, or the live test shown and hidden. */
  test: TopBarToggle
  onSave: () => void
  /** Saves any unsaved files, then opens the Deploy page. */
  onDeploy: () => void
  /** Opens the Unsaved changes tab. */
  onReview: () => void
}

export function IdeHeader({
  workflowId,
  workflowName,
  kind,
  version,
  historicalVersion,
  versionParam,
  deployState,
  dirtyCount,
  canEdit,
  testing,
  reviewing = false,
  toReview,
  viewOnlyReason,
  saving,
  test,
  onSave,
  onDeploy,
  onReview,
}: IdeHeaderProps) {
  const isMac = isMacPlatform()
  const hint = (id: IdeShortcutId) => formatShortcut(IDE_SHORTCUTS[id], isMac)
  const switchView = useSwitchView(workflowId)
  const links = useWorkflowLinks(workflowId)

  function handleOpenLatest() {
    void switchView('ide')
  }

  function handleSelectView(view: EditorView) {
    if (view === 'canvas') void switchView('canvas', { version: versionParam })
  }

  // Not `onClick={onReview}`: the click event would arrive as the path to review.
  function handleReview() {
    onReview()
  }

  const badge = buildDeployBadge(deployState)
  const topBarVersion: TopBarVersion =
    historicalVersion !== undefined
      ? { kind: 'viewing', version: historicalVersion, onBackToLatest: handleOpenLatest }
      : version
        ? { kind: 'current', version }
        : { kind: 'blank' }

  function deployTitle() {
    if (testing) return TESTING_REASON
    if (reviewing) return DECIDE_FIRST
    if (!canEdit || historicalVersion !== undefined)
      return readOnlyReason({ viewOnlyReason, olderVersion: historicalVersion !== undefined })
    if (version === undefined) return 'Nothing to deploy yet'
    return 'Deploy'
  }

  return (
    <UnifiedTopBar
      surface="code"
      name={workflowName}
      kind={kind}
      overviewHref={links.overview}
      version={topBarVersion}
      deployBadge={badge ? withHref(badge, links.deployments) : null}
      onSelectView={handleSelectView}
      viewOffReason={testing ? TESTING_REASON : undefined}
      accessBadge={viewOnlyReason ? { label: 'View only', title: viewOnlyReason } : undefined}
      extensions={
        <EditorExtensions
          slot="ide.toolbar"
          workflowId={workflowId}
          canEdit={canEdit && historicalVersion === undefined}
        />
      }
      test={test}
      saveStatus={
        <>
          {toReview && historicalVersion === undefined && <ReviewLink onOpen={toReview.onOpen} />}
          {canEdit && dirtyCount > 0 && (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={handleReview}
              title="Review the unsaved changes"
              className="h-8 px-2 text-xs text-status-warning hover:text-status-warning"
            >
              {dirtyCount} unsaved
            </Button>
          )}
        </>
      }
      save={
        (canEdit || (testing && !reviewing)) && (saving || dirtyCount > 0)
          ? {
              label: 'Save all',
              saving,
              disabled: saving || testing,
              title: saving
                ? 'Saving…'
                : testing
                  ? TESTING_REASON
                  : `Save all changes (${hint('saveAll')}). ${hint('save')} saves the open file.`,
              onClick: onSave,
            }
          : undefined
      }
      deploy={{
        onClick: onDeploy,
        disabled: !canEdit || testing || version === undefined || historicalVersion !== undefined,
        title: deployTitle(),
      }}
    />
  )
}

function withHref(badge: DeployBadge, href: string) {
  return { ...badge, href }
}
