import { useBlocker, useLocation, useNavigate } from '@tanstack/react-router'
import { useAppShortcuts } from '../../hooks/use-app-shortcuts'
import { inKeyOwningLayer } from '../../lib/shortcuts/key-context'
import { lazy, Suspense, useMemo, useRef, useState, useEffect } from 'react'
import { useQuery } from '@tanstack/react-query'
import { actionToast } from '../../lib/action-toast'
import { NodePalette } from './node-palette'
import { TemplatePicker } from './template-picker'
import { useLoadTemplate } from './use-load-template'
import { workflowTemplates } from '../../lib/workflow-templates'
import { ClientOnly } from './client-only'
import { CanvasSkeleton } from './canvas-skeleton'
import { LoadingView } from '../ui/loading-view'
import { clearWorkflowHistory, useWorkflowStore } from '../../stores/workflow-store'
import { flushPendingEdits } from '../../lib/pending-edits'
import { SimulationPanel } from './simulation-panel'
import { ValidationPanel } from './validation-panel'
import { useNodeRegistry } from '../../contexts/node-registry-context'
import { EditorToolbar } from './editor-toolbar'
import { EditorDialogs, type CanvasConfirmAction } from './editor-dialogs'
import { CanvasTriggerChangesBanner } from '../trigger/trigger-changes-banner'
import { TriggerSaveDialog } from '../trigger/trigger-save-dialog'
import { DeployDialogHost } from '../deploy/deploy-dialog'
import { CanvasNodeSettings } from './canvas-node-settings'
import { CodePreviewPanel } from './code-preview-panel'
import { VariablesPanel } from './variables-panel'
import { CanvasEmptyState } from './canvas-empty-state'
import { AssistantMarks } from './assistant-marks'
import { CanvasActions } from './canvas-actions'
import { CanvasTestBar } from './canvas-test-bar'
import { CanvasToolBar } from './canvas-tool-bar'
import { FitWhileBuilding } from './fit-while-building'
import { CanvasAssistant } from './canvas-assistant'
import { useEditorChat } from '../assistant/use-editor-chat'
import { CanvasTestRun, unsavedTestRun, type CanvasTestRunParts } from './canvas-test-run'
import { useShallow } from 'zustand/react/shallow'
import { useCanvasLayoutStore } from '../../stores/canvas-layout-store'
import {
  besideUnsavedEdits,
  buildWorkflowStoreState,
  nodeToSelectOnce,
  nodeParamApplied,
  deriveReadOnlyState,
  deriveDeploymentState,
} from '../../lib/hydrate-workflow'
import { surfaceSwitchTarget } from '../../lib/workflows/surfaces'
import { layGraph } from '../../lib/assistant/lay-proposal'
import { cn } from '../../lib/utils'
import { isOverlayToggle, withOverlay } from '../../lib/dashboard-paths'
import { MarketplaceDialog } from '../resources/marketplace-dialog'
import { offersTemplates } from '../../lib/workflows/template-offer'
import { useWorkflowPersistence } from '../../hooks/use-workflow-persistence'
import { useAutoSave } from '../../hooks/use-auto-save'
import { exportWorkflowFile } from '../../lib/export-workflow'
import { useApi, useApiReady } from '../../contexts/api-client-context'
import { canSaveCanvas } from '../../lib/canvas/save-gate'
import { useHeldView } from '../../hooks/use-steppy-test'
import { useEditorAccess, useItemSlugs } from '../../contexts/editor-scope-context'
import type { NameSwitchDone } from '@awaitstep/ir'
import { NameSwitchLine } from '../name-switch/name-switch-line'
import { switchedLine } from '../../lib/workflows/name-switch'

const LazyReactFlowProvider = lazy(() =>
  import('@xyflow/react').then((m) => ({ default: m.ReactFlowProvider })),
)

const LazyCanvas = lazy(() =>
  import('./workflow-canvas').then((m) => ({ default: m.WorkflowCanvas })),
)

/** The chat in the corner, clear of the canvas tools, unless that leaves too little to chat in. */
const UNDER_TOOLS_CLASS =
  'md:bottom-[72px] md:right-4 md:h-[min(560px,max(100%_-_284px,min(360px,100%_-_88px)))]'
/** With the Test panel open there is no height for both: it stands left of the tools, one column or two. */
const BESIDE_TOOLS_CLASS =
  'md:bottom-[72px] md:right-[100px] md:h-[min(560px,100%_-_88px)] md:[@media(max-height:820px)]:right-[162px]'

interface CanvasViewProps {
  workflowId: string
  versionParam?: string
  /** `true` opens the template picker; an id puts that template on an unsaved canvas. */
  template?: boolean | string
  kindParam?: 'workflow' | 'script'
  /** The editor URL's `?node=`: opens with this node selected and centred, if the version has it. */
  nodeParam?: string
  /** The editor URL's `?open=marketplace`: the marketplace over the graph. */
  marketplaceOpen: boolean
  /** The editor URL's `?chat=`: the Assistant's chat about the graph. */
  chatParam?: string
}

export function CanvasView({
  workflowId,
  versionParam,
  template,
  kindParam,
  nodeParam,
  marketplaceOpen,
  chatParam,
}: CanvasViewProps) {
  const api = useApi()
  // Functions never show the template picker — templates are workflow-shaped.
  const [showTemplatePicker, setShowTemplatePicker] = useState(
    template === true && kindParam !== 'script',
  )
  const [confirmAction, setConfirmAction] = useState<CanvasConfirmAction | null>(null)

  const ready = useApiReady()
  const { registry: nodeRegistry } = useNodeRegistry()
  const isNew = workflowId === 'new'

  const { metadata, nodeCount, isDirty } = useWorkflowStore(
    useShallow((s) => ({
      metadata: s.metadata,
      nodeCount: s.nodes.length,
      isDirty: s.isDirty,
    })),
  )
  // Actions only: never re-rendered by a graph change.
  const { resetWorkflowStore, setWorkflowId } = useWorkflowStore(
    useShallow((s) => ({
      resetWorkflowStore: s.reset,
      setWorkflowId: s.setWorkflowId,
    })),
  )
  // The store's, not the read's: a save moves it at once, the read only once refetched.
  const savedGraphHash = useWorkflowStore((s) => s.graphHash)

  // Cleanup on unmount
  useEffect(() => {
    return () => {
      resetWorkflowStore()
      // What was open belongs to this graph, not the next one; so does a test run's panel.
      useCanvasLayoutStore.getState().closeTool()
      useCanvasLayoutStore.getState().setVariablesEdited(false)
      useCanvasLayoutStore.getState().setTestRunOpen(false)
    }
  }, [resetWorkflowStore])

  // Navigation blocker
  const variablesEdited = useCanvasLayoutStore((s) => s.variablesEdited)
  const hasUnsavedChanges = isDirty || variablesEdited || (isNew && nodeCount > 0)
  const { proceed, reset, status, current, next } = useBlocker({
    // Opening the marketplace overlay stays on this graph; only a real
    // departure (or a view switch) asks about unsaved work.
    shouldBlockFn: ({ current: from, next: to }) => hasUnsavedChanges && !isOverlayToggle(from, to),
    enableBeforeUnload: () => hasUnsavedChanges,
    withResolver: true,
  })

  // Fetch workflow data
  const {
    data: fullData,
    isLoading: isLoadingWorkflow,
    error: workflowError,
  } = useQuery({
    queryKey: ['workflow-full', workflowId, versionParam],
    queryFn: () => api.getWorkflowFull(workflowId, versionParam),
    enabled: ready && !isNew,
    retry: false,
  })

  useEffect(() => {
    if (workflowError) actionToast.error('Couldn’t load the workflow')
  }, [workflowError])

  // Derive state from query data
  const { isReadOnly: isOlderVersion, readOnlyVersion } = deriveReadOnlyState(
    versionParam,
    fullData?.workflow?.currentVersionId,
    fullData?.versions,
  )
  // A Viewer sees the latest version as it is, with nothing to change or save.
  const access = useEditorAccess()
  const slugs = useItemSlugs()
  const location = useLocation()
  const navigate = useNavigate()
  const assistant = useEditorChat({ workflowId, isNew, chatParam })
  const { building, testing } = assistant
  useHeldView(workflowId, 'canvas', testing)
  // Steppy's changes show over what is saved until they are decided; the
  // person's own unsaved edits stay on screen instead.
  const proposed = isOlderVersion || isDirty ? null : assistant.proposed
  const reviewing = proposed !== null
  const shown = useMemo(
    () => (fullData && proposed ? layGraph(fullData, proposed) : fullData),
    [fullData, proposed],
  )
  const chatInCorner = assistant.open && !assistant.beside
  // While Steppy builds or tests, or its changes wait, the canvas only shows.
  const held = building || testing || reviewing
  const isReadOnly = isOlderVersion || !access.canEdit || held
  const { hasActiveDeployment, currentVersion, deployedVersion, hasUndeployedChanges } =
    deriveDeploymentState(fullData)
  const canPickTemplate = offersTemplates({ isNew, kindParam, fullData })

  // The URL's node is applied by the first hydration that has the graph, not
  // by every refetch after it, so saving never re-selects what was deselected.
  const appliedNodeParam = useRef<string | undefined>(undefined)
  // What the canvas was last filled from; a Reload fills it again, over unsaved edits.
  const hydrated = useRef<string | null>(null)
  const [reloads, setReloads] = useState(0)

  // The template the URL names is put on the canvas once: later reads keep what became of it.
  const startTemplate = workflowTemplates.find((t) => t.id === template)
  const startedFromTemplate = useRef(false)
  const loadTemplate = useLoadTemplate()

  // Hydrate store from server data
  useEffect(() => {
    if (isNew) {
      useWorkflowStore.setState({
        kind: kindParam ?? 'workflow',
        workflowEnvVars: [],
        dependencies: {},
        triggerCode: '',
        validationResult: null,
        simulationResult: null,
        isDirty: false,
        readOnly: false,
        graphHash: null,
      })
      setWorkflowId('new')
      // Loading a document is not an undoable edit — start from a clean slate
      // so ⌘Z can never rewind into another workflow's graph.
      clearWorkflowHistory()
      return
    }
    setWorkflowId(workflowId)
    if (shown?.workflow) {
      const selectNodeId = nodeToSelectOnce(nodeParam, appliedNodeParam.current)
      // Steppy's changes are never kept as edits of the person's own, nor the other way round.
      const drawn = `${workflowId}@${versionParam ?? ''}#${reloads}${reviewing ? '+' : ''}`
      // Read again under unsaved edits (a deploy, the Assistant, a change elsewhere): they stay.
      const keepsEdits = hydrated.current === drawn && useWorkflowStore.getState().isDirty
      hydrated.current = drawn
      const fresh = buildWorkflowStoreState(
        shown.workflow,
        shown.version,
        currentVersion,
        isReadOnly,
        {
          handlerModules: shown.handlers.modules,
          selectNodeId,
          keepSelectedNodeId: useWorkflowStore.getState().selectedNodeId,
          graphHash: shown.graphHash,
          heldGraphHash: useWorkflowStore.getState().graphHash,
        },
      )
      useWorkflowStore.setState(keepsEdits ? besideUnsavedEdits(fresh) : fresh)
      if (keepsEdits) return
      clearWorkflowHistory()
      const selected = useWorkflowStore.getState().selectedNodeId
      appliedNodeParam.current = nodeParamApplied({
        param: nodeParam,
        applied: appliedNodeParam.current,
        wanted: selectNodeId,
        selected,
      })
      // A step the URL names is there to be looked at: its inspector opens
      // even if it was hidden.
      if (selectNodeId && selected === selectNodeId) {
        useCanvasLayoutStore.getState().setInspectorOpen(true)
      }
      if (startTemplate && canPickTemplate && !isReadOnly && !startedFromTemplate.current) {
        startedFromTemplate.current = true
        loadTemplate(startTemplate)
      }
    }
    // Keyed on the version, not on `isReadOnly`: a role change mid-session must
    // not rebuild the store and drop unsaved edits (the API refuses the save).
  }, [
    workflowId,
    isNew,
    kindParam,
    nodeParam,
    shown,
    setWorkflowId,
    isOlderVersion,
    currentVersion,
    reloads,
  ])

  // While Steppy builds or tests, or its changes wait, the canvas shows its work and takes no edits:
  // this person's own screen only, never a lock for others.
  useEffect(() => {
    useWorkflowStore.setState({ readOnly: isReadOnly })
    if (held) useCanvasLayoutStore.getState().closeToolPanels()
  }, [building, testing, reviewing])

  // Persistence (save + deploy)
  const {
    handleSave,
    saveNow,
    handleDeploy,
    saveSilent,
    isSaving,
    lastSavedAt,
    saveError,
    saveConflict,
    reload,
    reloading,
  } = useWorkflowPersistence({
    workflowId,
    isNew,
    isDirty,
    hasVersion: !!fullData?.workflow?.currentVersionId,
    nodeRegistry,
    kind: kindParam,
  })

  // Code saved this workflow under the canvas: the way on is to load what is
  // saved now. Unsaved canvas edits go with it, so they are asked about first.
  function handleReload() {
    if (isDirty) setConfirmAction('reload')
    else handleConfirmReload()
  }

  function handleConfirmReload() {
    void reload().then((read) => {
      if (read) setReloads((n) => n + 1)
    })
  }

  // Switching to the Code view is a switch, not a departure, and it is the
  // one blocked navigation worth offering to save for.
  // What needs a look after the names were switched goes on the check card
  // once the canvas holds the switched graph: drawing a saved workflow clears the card.
  const [switched, setSwitched] = useState<NameSwitchDone | null>(null)
  useEffect(() => {
    if (!switched || switched.graphHash !== savedGraphHash) return
    setSwitched(null)
    useWorkflowStore.setState({
      simulationResult: null,
      validationResult: {
        canPublish: true,
        issues: switched.review.map((one) => ({
          severity: 'warning' as const,
          nodeId: one.nodeId,
          nodeName: one.name,
          message: one.message,
        })),
      },
    })
  }, [switched, savedGraphHash])

  async function handleBeforeNameSwitch() {
    return useWorkflowStore.getState().isDirty ? saveNow() : true
  }

  function handleNamesSwitched(done: NameSwitchDone) {
    if (done.review.length === 0) actionToast.success(switchedLine(done))
    // The canvas draws the saved workflow by itself: the switch had it read again.
    else setSwitched(done)
  }

  const switchTarget = status === 'blocked' ? surfaceSwitchTarget({ current, next }) : null

  function handleSaveAndSwitch() {
    void saveNow().then((saved) => {
      // `proceed()` resumes the navigation that was already blocked, which
      // is the only option that does not re-run shouldBlockFn — that still
      // closes over the pre-save isDirty, so a fresh navigate() here would
      // simply be blocked again. The switch's own search (no ?version= on an
      // editable canvas) is what keeps this landing on the version the save
      // just created.
      if (saved) proceed?.()
      // A refused save puts its reasons in the validation panel and on the
      // node badges — both behind this dialog, so close it and stay.
      else reset?.()
    })
  }

  // ⌘S saves too, as in the Code view, instead of the browser's Save Page.
  // Off whenever the toolbar's Save button is, but the key is still consumed.
  // A key pressed while typing writes the field first, so the save takes what
  // was just typed and judges "anything to save" by the store as it is now.
  function handleSaveKey() {
    flushPendingEdits()
    const dirty = useWorkflowStore.getState().isDirty
    if (canSaveCanvas({ readOnly: isReadOnly, isSaving, isDirty: dirty, saveConflict })) {
      handleSave()
    }
  }

  useAppShortcuts('canvas', { canvasSave: handleSaveKey })
  const saveKeyRef = useRef(handleSaveKey)
  saveKeyRef.current = handleSaveKey

  // ⌘↵ saves from anywhere on the canvas, including while typing in a
  // config field (chords fire in fields; plain keys never do).
  useEffect(() => {
    function handleSaveShortcut(e: KeyboardEvent) {
      if (e.key !== 'Enter' || !(e.metaKey || e.ctrlKey)) return
      // A dialog above the canvas keeps its own keys: ⌘↵ in it is not "save the canvas".
      // The node's docked settings are not such a dialog: ⌘↵ there saves, as in a field.
      if (inKeyOwningLayer(e.target, '[role="dialog"]')) return
      e.preventDefault()
      saveKeyRef.current()
    }
    window.addEventListener('keydown', handleSaveShortcut)
    return () => window.removeEventListener('keydown', handleSaveShortcut)
  }, [])

  // Auto-save 30s after the last meaningful change. Skipped on read-only
  // workflows, on never-saved workflows (so a stray drag on /new doesn't
  // create a phantom workflow) and once Code has moved the workflow (every
  // save would be refused until Reload).
  useAutoSave({
    enabled: !isReadOnly && !isNew && !saveConflict,
    save: saveSilent,
  })

  // A new workflow has its id from its first save, before the page's address catches up.
  const savedId = useWorkflowStore((s) => s.workflowId)
  const deployId = isNew ? (savedId ?? workflowId) : workflowId

  function handleOpenTemplatePicker() {
    if (nodeCount > 0) setConfirmAction('switch-template')
    else setShowTemplatePicker(true)
  }

  // The marketplace is a routed overlay, so the URL says it is open and the
  // canvas (and its unsaved graph) stays mounted underneath.
  function handleBrowseMarketplace() {
    void navigate({ href: withOverlay(location.href, 'marketplace'), replace: true })
  }

  function handleCloseMarketplace() {
    void navigate({ href: withOverlay(location.href, null), replace: true })
  }

  // A workflow with no row has no session to ask for: its button says to save first.
  function renderWithTestRun(render: (parts: CanvasTestRunParts) => React.ReactNode) {
    // Nor has one that did not load.
    if (isNew || !fullData) return render(unsavedTestRun())
    return (
      <CanvasTestRun
        workflowId={workflowId}
        versionId={fullData.workflow?.currentVersionId ?? null}
        graphHash={isOlderVersion ? null : savedGraphHash}
        viewingOlder={isOlderVersion}
        isDirty={isDirty}
        viewOnlyReason={access.canEdit ? null : (access.reason ?? 'View only')}
        undecided={assistant.waiting || reviewing}
        proposed={proposed}
        asked={assistant.asked}
        onSave={saveNow}
        kind={fullData.workflow?.kind === 'script' ? 'script' : 'workflow'}
      >
        {render}
      </CanvasTestRun>
    )
  }

  // Show skeleton while waiting for workflow data (skip for new workflows)
  const showSkeleton = !isNew && !workflowError && (isLoadingWorkflow || !fullData)

  return (
    <ClientOnly fallback={<CanvasSkeleton />}>
      <Suspense fallback={<CanvasSkeleton />}>
        <LoadingView isLoading={showSkeleton} LoadingPlaceholder={CanvasSkeleton}>
          <LazyReactFlowProvider>
            {renderWithTestRun((testRun) => (
              <div className="fixed inset-0 flex flex-col overflow-hidden bg-background">
                <EditorToolbar
                  workflowId={workflowId}
                  isNew={isNew}
                  workflowName={metadata.name}
                  kind={isNew ? kindParam : fullData?.workflow?.kind}
                  currentVersion={currentVersion}
                  nodeCount={nodeCount}
                  isDirty={isDirty}
                  hasActiveDeployment={hasActiveDeployment}
                  hasUndeployedChanges={hasUndeployedChanges}
                  deployedVersion={deployedVersion?.version}
                  onSave={handleSave}
                  isSaving={isSaving}
                  lastSavedAt={lastSavedAt}
                  saveError={saveError}
                  saveConflict={saveConflict}
                  onReload={handleReload}
                  reloading={reloading}
                  onDeploy={handleDeploy}
                  readOnly={isReadOnly}
                  olderVersion={isOlderVersion}
                  readOnlyVersion={readOnlyVersion}
                  viewOnlyReason={access.reason ?? undefined}
                  building={building}
                  testing={testing}
                  reviewing={reviewing}
                  toReview={assistant.waiting ? { onOpen: assistant.onOpen } : undefined}
                  versionParam={versionParam}
                />
                {!isNew && (
                  <NameSwitchLine
                    workflowId={workflowId}
                    // Not on an older version, nor while Steppy works or its changes wait.
                    allowed={!isReadOnly && !assistant.waiting}
                    onBeforeSwitch={handleBeforeNameSwitch}
                    onSwitched={handleNamesSwitched}
                  />
                )}
                <div className="relative flex min-h-0 flex-1">
                  <div className="relative min-w-0 flex-1 overflow-hidden">
                    <AssistantMarks
                      org={slugs.org}
                      chatId={building ? null : assistant.chatId}
                      workflowId={workflowId}
                      proposed={proposed?.changes ?? null}
                    >
                      <LazyCanvas
                        focusNodeId={nodeParam}
                        workflowId={isNew ? null : workflowId}
                        versionParam={versionParam}
                      />
                    </AssistantMarks>
                    <FitWhileBuilding building={building} nodeCount={nodeCount} />
                    {!isReadOnly && nodeCount === 0 && !showTemplatePicker && !assistant.open && (
                      <CanvasEmptyState
                        onSeeTemplates={canPickTemplate ? handleOpenTemplatePicker : undefined}
                      />
                    )}
                    {canPickTemplate && !isReadOnly && showTemplatePicker && (
                      <TemplatePicker onDismiss={() => setShowTemplatePicker(false)} />
                    )}
                    {!isReadOnly && (
                      <div className="pointer-events-none absolute inset-x-0 top-4 z-10 flex justify-center px-4 [&>*]:pointer-events-auto">
                        <CanvasTriggerChangesBanner />
                      </div>
                    )}
                    {/* The tools at the right edge, and beside them the steps to add or the variables. */}
                    <div
                      className={cn(
                        'pointer-events-none absolute bottom-24 right-4 top-4 z-10 flex items-start gap-3 [&>*]:pointer-events-auto',
                        // What a tool opens comes over the chat in the corner.
                        chatInCorner && 'md:z-[35]',
                      )}
                    >
                      {!isReadOnly && <NodePalette onBrowseMarketplace={handleBrowseMarketplace} />}
                      {!isNew && <VariablesPanel key={workflowId} workflowId={workflowId} />}
                      <CanvasToolBar
                        isNew={isNew}
                        readOnly={isOlderVersion || !access.canEdit}
                        building={held}
                        onOpenTemplatePicker={
                          canPickTemplate ? handleOpenTemplatePicker : undefined
                        }
                      />
                    </div>
                    {/* Test workflow floats at the bottom centre. */}
                    <div className="pointer-events-none absolute inset-x-0 bottom-0 z-20 flex flex-col items-center pb-4 max-[900px]:pb-16 [&>*]:pointer-events-auto">
                      {!testRun.dock && (
                        <CanvasTestBar testRun={testRun.toggle} empty={nodeCount === 0} />
                      )}
                    </div>
                    <div className="absolute bottom-4 right-4 z-10 max-[460px]:bottom-[108px]">
                      <CanvasActions
                        workflowId={isNew ? null : workflowId}
                        canCheck={!isReadOnly && !assistant.beside}
                        onExport={exportWorkflowFile}
                        reviewing={reviewing}
                        empty={nodeCount === 0}
                      />
                    </div>
                    {/* The generated code and what a check found open above their buttons, clear of Test workflow. */}
                    <div
                      className={cn(
                        'pointer-events-none absolute bottom-[60px] right-4 top-4 z-10 flex flex-col items-end justify-end gap-3 max-[900px]:bottom-[108px] max-[460px]:bottom-[152px] [&>*]:pointer-events-auto',
                        // Beside the chat in the corner, or over it where there is no room.
                        chatInCorner &&
                          (testRun.dock
                            ? 'min-[1180px]:right-[574px] md:max-[1180px]:z-[35]'
                            : 'min-[1100px]:right-[432px] md:max-[1100px]:z-[35]'),
                      )}
                    >
                      <SimulationPanel />
                      <ValidationPanel />
                      <CodePreviewPanel />
                    </div>
                    <CanvasNodeSettings />
                  </div>
                  <CanvasAssistant
                    assistant={assistant}
                    workflowId={workflowId}
                    onCanvas
                    unsaved={isDirty}
                    onSave={saveNow}
                    // Above the canvas's own buttons, under what they open.
                    buttonClassName="bottom-[72px] right-4 z-[5] max-[460px]:bottom-[152px]"
                    cornerClassName={testRun.dock ? BESIDE_TOOLS_CLASS : UNDER_TOOLS_CLASS}
                  />
                </div>
                {testRun.dock}
              </div>
            ))}
            <TriggerSaveDialog />
            <EditorDialogs
              confirmAction={confirmAction}
              setConfirmAction={setConfirmAction}
              onConfirmSwitchTemplate={() => setShowTemplatePicker(true)}
              onConfirmReload={handleConfirmReload}
              blockerStatus={status}
              onBlockerProceed={proceed}
              onBlockerReset={reset}
              switchTarget={switchTarget}
              canSave={!isReadOnly}
              saveConflict={saveConflict}
              unsavedVariables={variablesEdited ? (isDirty ? 'too' : 'only') : 'none'}
              onSaveAndSwitch={handleSaveAndSwitch}
              isSaving={isSaving}
            />
            <DeployDialogHost workflowId={deployId} />
            {marketplaceOpen && (
              <MarketplaceDialog org={slugs.org} onClose={handleCloseMarketplace} />
            )}
          </LazyReactFlowProvider>
        </LoadingView>
      </Suspense>
    </ClientOnly>
  )
}
