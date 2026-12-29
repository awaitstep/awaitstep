import { useSwitchView } from '../../hooks/use-switch-view'
import type { EditorView } from '../workflows/view-switch'
import { UnifiedTopBar } from '../workflows/unified-top-bar'
import { useWorkflowLinks } from '../../lib/workflows/detail-links'
import { deployBadge } from '../../lib/workflows/deploy-badge'
import { isMacPlatform } from '../../lib/platform'
import { SaveStatusIndicator } from './save-status-indicator'
import { DECIDE_FIRST, DECIDE_TO_EDIT, TESTING_REASON } from '../../lib/assistant/lay-proposal'
import { ReviewLink } from '../assistant/review-link'
import { EditorExtensions } from '../../extensions/editor-extensions'
import { readOnlyReason } from '../../lib/workflows/read-only-reason'
import { canSaveCanvas } from '../../lib/canvas/save-gate'
import { BLANK_DEPLOY_REASON, canvasTopBarVersion } from './canvas-top-bar-version'

const BUILDING_REASON = 'Steppy is building'

export interface EditorToolbarProps {
  workflowId: string
  isNew: boolean
  workflowName: string
  /** `'workflow'` (default) or `'script'`. Surfaces a "Function" pill in the header. */
  kind?: 'workflow' | 'script'
  currentVersion: number
  nodeCount: number
  isDirty: boolean
  hasActiveDeployment: boolean
  hasUndeployedChanges: boolean | string | undefined
  deployedVersion: number | undefined
  onSave: () => void
  isSaving: boolean
  lastSavedAt?: Date | null
  saveError?: string | null
  /** Code saved this workflow since the canvas loaded it: Save is withdrawn until Reload. */
  saveConflict?: boolean
  onReload?: () => void
  reloading?: boolean
  onDeploy: () => void
  readOnly?: boolean
  /** Read-only because `?version=` names an older version than the latest. */
  olderVersion?: boolean
  /** That older version's number; missing when it is beyond the versions the page loaded. */
  readOnlyVersion?: number
  /** The viewer's role can't edit (a Viewer); the reason is theirs to read. */
  viewOnlyReason?: string
  /** The Assistant is changing the workflow: nothing here can be saved or deployed meanwhile. */
  building?: boolean
  /** Steppy tests the workflow: nothing is edited, and the view stays, until that ends. */
  testing?: boolean
  /** Steppy's changes show over the workflow: they are decided before anything is edited. */
  reviewing?: boolean
  /** Changes of Steppy wait; opens the chat they wait in. */
  toReview?: { onOpen: (() => void) | null }
  /** The `?version=` being viewed, carried over to the code workspace link. */
  versionParam?: string
}

export function EditorToolbar({
  workflowId,
  isNew,
  workflowName,
  kind,
  currentVersion,
  nodeCount,
  isDirty,
  hasActiveDeployment,
  hasUndeployedChanges,
  deployedVersion,
  onSave,
  isSaving,
  lastSavedAt,
  saveError,
  saveConflict,
  onReload,
  reloading,
  onDeploy,
  readOnly,
  olderVersion,
  readOnlyVersion,
  viewOnlyReason,
  building = false,
  testing = false,
  reviewing = false,
  toReview,
  versionParam,
}: EditorToolbarProps) {
  const switchView = useSwitchView(workflowId)
  const links = useWorkflowLinks(workflowId)
  const isMac = isMacPlatform()
  const saveHint = isMac ? '⌘S' : 'Ctrl+S'
  const viewOnly = !!readOnly && !building && !testing && !reviewing && !!viewOnlyReason
  // ?version= is carried only while actually viewing an older version. On
  // an editable canvas it names the version that is current *right now*,
  // which a save immediately supersedes — carrying it would land
  // Save-and-switch on a read-only version without the save in it.
  function handleOpenCode() {
    void switchView('ide', { version: readOnly ? versionParam : undefined })
  }

  function handleSelectView(view: EditorView) {
    if (view === 'code') handleOpenCode()
  }

  function handleOpenLatest() {
    void switchView('canvas')
  }

  const blank = nodeCount === 0 && (isNew || currentVersion === 0)
  const reason = building
    ? BUILDING_REASON
    : testing
      ? TESTING_REASON
      : reviewing
        ? DECIDE_FIRST
        : readOnlyReason({ viewOnlyReason, olderVersion })

  function saveTitle() {
    if (reviewing && !building && !testing) return DECIDE_TO_EDIT
    if (readOnly) return reason
    if (saveConflict) return 'Reload to continue'
    if (isSaving) return 'Saving…'
    if (!isDirty) return 'No changes to save'
    return `Save a new version (${saveHint})`
  }

  return (
    <UnifiedTopBar
      surface="canvas"
      name={workflowName}
      kind={kind}
      overviewHref={isNew ? undefined : links.overview}
      version={canvasTopBarVersion({
        isNew,
        currentVersion,
        olderVersion,
        readOnlyVersion,
        onBackToLatest: handleOpenLatest,
      })}
      deployBadge={
        hasActiveDeployment
          ? {
              ...deployBadge({
                hasActiveDeployment,
                hasUndeployedChanges,
                deployedVersion,
                currentVersion,
              })!,
              href: links.deployments,
            }
          : null
      }
      // A workflow that exists has files to write, saved version or not; only
      // an unsaved new one has no row for them. Switching away from a dirty
      // canvas is blocked, so this raises the switch dialog rather than
      // losing the graph.
      showViewSwitch={!isNew}
      onSelectView={handleSelectView}
      viewOffReason={testing ? TESTING_REASON : undefined}
      accessBadge={viewOnly ? { label: 'View only', title: viewOnlyReason } : undefined}
      extensions={
        <EditorExtensions slot="canvas.toolbar" workflowId={workflowId} canEdit={!readOnly} />
      }
      saveStatus={
        <>
          {toReview && !olderVersion && <ReviewLink onOpen={toReview.onOpen} />}
          {!readOnly && (isDirty || !toReview) && (
            <SaveStatusIndicator
              isDirty={isDirty}
              isSaving={isSaving}
              lastSavedAt={lastSavedAt ?? null}
              saveError={saveError ?? null}
              conflict={saveConflict}
              onReload={onReload}
              reloading={reloading}
            />
          )}
        </>
      }
      save={{
        label: 'Save',
        saving: isSaving,
        disabled: !canSaveCanvas({
          readOnly: !!readOnly,
          isSaving,
          isDirty,
          saveConflict: !!saveConflict,
        }),
        title: saveTitle(),
        onClick: onSave,
      }}
      deploy={{
        onClick: onDeploy,
        disabled: !!readOnly || blank,
        title: readOnly ? reason : blank ? BLANK_DEPLOY_REASON : 'Deploy',
      }}
    />
  )
}
