import { lazy, Suspense, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { Group, Panel, Separator } from 'react-resizable-panels'
import type { Layout, LayoutChangedMeta } from 'react-resizable-panels'
import { useShallow } from 'zustand/react/shallow'
import { PROJECT_HANDLERS_PATH } from '@awaitstep/ir'
import { FUNCTION_MODULE_PATH } from '@awaitstep/codegen'
import type { WorkflowFull, WorkflowSource } from '../../lib/api-client'
import { reviewOrder } from '../../lib/ide/review'
import { deriveDeploymentState } from '../../lib/hydrate-workflow'
import { filePathOfTab } from '../../lib/ide/tabs'
import type { useWorkspaceActions } from '../../hooks/use-workspace-actions'
import type { WorkspaceData } from '../../hooks/use-workspace-data'
import { HANDLER_SCHEDULED_PATH } from '@awaitstep/ir'
import { scheduleMissing } from '../../lib/ide/schedule-gap'
import { testRunToggle } from '../../lib/workflows/test-run-toggle'
import { fetchHandlerSkipped } from '../../lib/ide/fetch-skipped'
import { useWorkflowStore } from '../../stores/workflow-store'
import type { ProjectFilesController } from '../../hooks/use-project-files'
import type { useWorkspaceSession } from '../../hooks/use-workspace-session'
import { useEditorAccess } from '../../contexts/editor-scope-context'
import { useIdeLayoutStore, type IdeLayoutKey } from '../../stores/ide-layout-store'
import { useIdeStore } from '../../stores/ide-store'
import { useDeployDialogStore } from '../../stores/deploy-dialog-store'
import { DeployDialogHost } from '../deploy/deploy-dialog'
import { BottomDock } from './bottom-dock'
import { CommandPalette } from './command-palette'
import { EditorGroup } from './editor-group'
import { FileExplorer } from './file-explorer'
import { IdeHeader } from './ide-header'
import { QuickOpenDialog } from './quick-open-dialog'
import { RunConfirmDialog } from './run-confirm-dialog'
import { SearchRunner } from './search-runner'
import { SideBar } from './side-bar'
import { SideBarTabs } from './side-bar-tabs'
import { StatusBar } from './status-bar'
import { StepsView } from './steps-view'
import { NodeEditProvider } from './node-edit-context'
import { CodeTriggerSheet } from '../trigger/code-trigger-entry'
import { TriggerSaveDialog } from '../trigger/trigger-save-dialog'
import { StepSyncProvider } from './step-sync-context'

// React Flow and every node component would otherwise load on each visit to
// the code workspace, preview open or not.
const LazyCanvasPreview = lazy(() =>
  import('./canvas-preview').then((m) => ({ default: m.CanvasPreview })),
)

/** Both side panels open keeps the original key, so saved sizes from before still apply. */
function workspaceLayoutKeyFor(explorerOpen: boolean, previewOpen: boolean): string {
  if (explorerOpen && previewOpen) return 'workspace'
  return `workspace:${explorerOpen ? 'explorer' : 'main'}${previewOpen ? '+preview' : ''}`
}

interface WorkspaceLayoutProps {
  workflowId: string
  fullData: WorkflowFull
  /** The version being shown; null for a workflow nobody has saved on the canvas yet. */
  version: WorkflowFull['version']
  source: WorkflowSource
  data: WorkspaceData
  session: ReturnType<typeof useWorkspaceSession>
  handlers: ReturnType<typeof useWorkspaceActions>
  projectFiles: ProjectFilesController
  /** The open file with unsaved edits applied. */
  activeFile: { path: string; source: string } | null
  /** Pinned only while reading an older version. */
  linkVersion: string | undefined
  /** Panel sizes as saved when the workspace mounted; the groups read them once. */
  initialLayouts: ReturnType<typeof useIdeLayoutStore.getState>['layouts']
  /** The dialogs, rendered inside the workspace so they share its stacking and keys. */
  dialogs: ReactNode
}

/**
 * The code workspace's frame: header, the resizable explorer / editor / dock /
 * preview panes, the status bar and the palette, inside the Steps sync.
 * Panel visibility and sizes come straight from the layout store.
 */
export function WorkspaceLayout({
  workflowId,
  fullData,
  version,
  source,
  data,
  session,
  handlers,
  projectFiles,
  activeFile,
  linkVersion,
  initialLayouts,
  dialogs,
}: WorkspaceLayoutProps) {
  const access = useEditorAccess()
  const [actionBarSlot, setActionBarSlot] = useState<HTMLDivElement | null>(null)
  const workspaceRef = useRef<HTMLDivElement>(null)
  const [editorPane, setEditorPane] = useState<HTMLDivElement | null>(null)
  const [dockInset, setDockInset] = useState(0)

  // The action bar is centred on the window, like the Canvas | Code switch, but
  // must sit above the dock: measure how far the editor's bottom edge is above
  // the workspace's as either resizes (a DOM measurement, so an effect).
  useEffect(() => {
    const workspace = workspaceRef.current
    if (!workspace || !editorPane || typeof ResizeObserver === 'undefined') return
    function measure() {
      const gap =
        workspace!.getBoundingClientRect().bottom - editorPane!.getBoundingClientRect().bottom
      setDockInset(Math.max(0, Math.round(gap)))
    }
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(workspace)
    observer.observe(editorPane)
    return () => observer.disconnect()
  }, [editorPane])
  // The Trigger node as Code shows it: the saved version with pending edits.
  const trigger = useWorkflowStore((s) => s.trigger)
  const {
    isHistorical,
    readOnlyVersion,
    canEdit,
    storedPaths,
    virtualPaths,
    stepPaths,
    stepSourceByNode,
    baseline,
    files,
    projectPaths,
    usage,
    shownDirty,
    unsavedCount,
    trees,
    problemGroups,
    problemCounts,
    savedAt,
    editabilityOf,
  } = data
  const { testSession, runAction, status, commands, actions: sessionActions } = session
  const {
    actions,
    review,
    activeDirty,
    activeMovedOnServer,
    handleEditorChange,
    handleRenameFile,
    handleDeleteRequest,
    handleDeleteFolderRequest,
    handleConvertRequest,
    handleCreateFile,
    handleRevertFile,
    handleFocusEditor,
    handleOpenLatest,
    handleOpenCanvas,
    handleReview,
    handleSaveAsFile,
    handleShowSession,
    handleShowProblems,
  } = handlers
  const activePath = useIdeStore((s) => s.activePath)
  // The step whose editable source is the active file: the palette offers
  // "New Step After Current Step" only where there is one to place it after.
  const activeStepId = useMemo(() => {
    if (activePath === null) return null
    for (const [nodeId, path] of stepSourceByNode) {
      if (path === activePath) return nodeId
    }
    return null
  }, [activePath, stepSourceByNode])
  const { explorerOpen, dockOpen, previewOpen, setLayout } = useIdeLayoutStore(
    useShallow((s) => ({
      explorerOpen: s.explorerOpen,
      dockOpen: s.dockOpen,
      previewOpen: s.previewOpen,
      setLayout: s.setLayout,
    })),
  )
  const workspaceLayoutKey = workspaceLayoutKeyFor(explorerOpen, previewOpen)
  const activeIsStoredFile = activePath !== null && storedPaths.has(activePath)
  const activeIsHandlersFile = activePath === PROJECT_HANDLERS_PATH
  const { hasActiveDeployment, hasUndeployedChanges, deployedVersion, currentVersion } =
    deriveDeploymentState(fullData)
  const deployState = {
    hasActiveDeployment,
    hasUndeployedChanges,
    deployedVersion: deployedVersion?.version,
    currentVersion,
  }

  // The requested layout is the one before size constraints clipped it,
  // which is what should come back on the next mount.
  const handleLayoutChanged = (key: IdeLayoutKey) => (layout: Layout, meta: LayoutChangedMeta) => {
    if (meta.isUserInteraction) setLayout(key, meta.requestedLayout ?? layout)
  }

  // Esc from the preview hands the keyboard back to the editor.
  function handleReturnToEditor(event: React.KeyboardEvent) {
    if (event.key === 'Escape') useIdeStore.getState().editorHandle?.focus()
  }

  const fetchSkipped = fetchHandlerSkipped(fullData.workflow.kind, fullData.liveDeployments ?? [])

  const scheduleGap = scheduleMissing({
    hasScheduledModule: files.has(HANDLER_SCHEDULED_PATH),
    trigger,
  })

  // Deploy what is on screen: unsaved files become their version first, as the
  // canvas does, and a refused save stops short of the Deploy page.
  const openDeploy = useDeployDialogStore((s) => s.openDeploy)

  async function handleDeploy() {
    if (!canEdit || !version) return
    if (unsavedCount > 0) {
      const saved = await projectFiles.saveAll()
      if (saved < unsavedCount) return
    }
    openDeploy(workflowId)
  }

  function handleToggleTestRun() {
    const layout = useIdeLayoutStore.getState()
    if (layout.dockOpen && layout.dockTab === 'session') layout.toggleDock()
    else layout.showDock('session')
  }

  const sessionShown = useIdeLayoutStore((s) => s.dockOpen && s.dockTab === 'session')
  const testRun = testRunToggle({
    status: testSession.session?.status ?? null,
    starting: testSession.starting,
    open: sessionShown,
    blockedReason: canEdit ? session.blockedReason : (access.reason ?? 'View only'),
    onStart: sessionActions.startSession,
    onToggle: handleToggleTestRun,
  })

  const view = (
    <div className="fixed inset-0 flex flex-col overflow-hidden bg-background">
      <SearchRunner files={files} projectPaths={projectPaths} libraryPaths={data.libraryPaths} />
      <IdeHeader
        workflowId={workflowId}
        workflowName={fullData.workflow.name}
        kind={fullData.workflow.kind}
        {...(version && { version: version.version })}
        {...(version && isHistorical && { historicalVersion: readOnlyVersion ?? version.version })}
        {...(linkVersion !== undefined && { versionParam: linkVersion })}
        deployState={deployState}
        dirtyCount={unsavedCount}
        canEdit={canEdit}
        {...(access.reason && { viewOnlyReason: access.reason })}
        saving={projectFiles.busy}
        onSave={actions.saveAll}
        onDeploy={handleDeploy}
        testRun={testRun}
        actionBarSlot={actionBarSlot}
      />
      <div ref={workspaceRef} className="relative min-h-0 flex-1">
        {/* Centred on the window, above the dock when it is open. */}
        <div
          ref={setActionBarSlot}
          style={{ bottom: dockInset + 16 }}
          className="pointer-events-none absolute inset-x-0 z-20 flex justify-center [&>*]:pointer-events-auto"
        />
        <Group
          orientation="horizontal"
          className="h-full"
          defaultLayout={initialLayouts[workspaceLayoutKey]}
          onLayoutChanged={handleLayoutChanged(workspaceLayoutKey)}
        >
          {explorerOpen && (
            <>
              <Panel id="explorer" defaultSize="18" minSize={180} maxSize="40">
                <SideBar
                  files={files}
                  onEscape={handleFocusEditor}
                  steps={
                    <StepsView
                      tabs={<SideBarTabs view="steps" />}
                      onEscape={handleFocusEditor}
                      canEdit={canEdit}
                      readOnlyMessage={data.workspace?.message ?? null}
                      onCreateStep={projectFiles.createStep}
                      onUndoGraphEdit={projectFiles.undoGraphOp}
                    />
                  }
                  explorer={
                    <FileExplorer
                      tabs={<SideBarTabs view="explorer" />}
                      project={trees.project}
                      library={trees.library}
                      generated={trees.generated}
                      dirty={shownDirty}
                      unsavedPaths={reviewOrder(shownDirty)}
                      onReview={handleReview}
                      virtual={virtualPaths}
                      stepPaths={stepPaths}
                      canEdit={canEdit}
                      usage={usage}
                      onCreateFile={handleCreateFile}
                      onEscape={handleFocusEditor}
                      onRenameFile={handleRenameFile}
                      onDelete={handleDeleteRequest}
                      onDeleteFolder={handleDeleteFolderRequest}
                      onConvert={handleConvertRequest}
                    />
                  }
                />
              </Panel>
              <Separator className="w-px bg-border transition-colors hover:bg-primary/50" />
            </>
          )}
          <Panel id="main" minSize="40">
            <Group
              orientation="vertical"
              className="h-full"
              defaultLayout={initialLayouts.editor}
              onLayoutChanged={handleLayoutChanged('editor')}
            >
              <Panel id="editor" minSize="30" elementRef={setEditorPane}>
                <EditorGroup
                  workflowId={workflowId}
                  files={files}
                  dirty={shownDirty}
                  editabilityOf={editabilityOf}
                  libraryFiles={data.libraryFiles}
                  onChange={handleEditorChange}
                  onRevertFile={handleRevertFile}
                  virtualPaths={virtualPaths}
                  historical={isHistorical}
                  onOpenLatest={handleOpenLatest}
                  onSaveAsFile={handleSaveAsFile}
                  onConvertHandlers={handleConvertRequest}
                  onOpenCanvas={handleOpenCanvas}
                  scheduleMissing={scheduleGap}
                  fetchSkipped={fetchSkipped}
                  run={{
                    label: runAction.intent.label,
                    busy: runAction.intent.kind === 'busy',
                    onRun: sessionActions.run,
                  }}
                  review={review}
                />
              </Panel>
              {dockOpen && (
                <>
                  <Separator className="h-px bg-border transition-colors hover:bg-primary/50" />
                  <Panel id="dock" defaultSize="28" minSize={120} maxSize="70">
                    <BottomDock
                      workflowId={workflowId}
                      groups={problemGroups}
                      savedAt={savedAt}
                      testSession={testSession}
                      hasVersion={session.hasVersion}
                      activeFile={activeFile}
                      onSaveAll={projectFiles.saveAll}
                      onTrigger={sessionActions.triggerSession}
                      kind={fullData.workflow.kind === 'script' ? 'script' : 'workflow'}
                    />
                  </Panel>
                </>
              )}
            </Group>
          </Panel>
          {previewOpen && (
            <>
              <Separator className="w-px bg-border transition-colors hover:bg-primary/50" />
              <Panel id="preview" defaultSize="28" minSize={240} maxSize="50">
                <div className="flex h-full flex-col bg-card" onKeyDown={handleReturnToEditor}>
                  <Suspense fallback={null}>
                    <LazyCanvasPreview
                      workflowId={workflowId}
                      {...(linkVersion !== undefined && { versionParam: linkVersion })}
                    />
                  </Suspense>
                </div>
              </Panel>
            </>
          )}
        </Group>
      </div>
      <StatusBar
        version={
          version ? (isHistorical ? (readOnlyVersion ?? version.version) : version.version) : null
        }
        historical={isHistorical}
        session={status}
        errors={problemCounts.error}
        warnings={problemCounts.warning}
        unsaved={unsavedCount}
        canEdit={canEdit}
        activePath={filePathOfTab(activePath)}
        readOnly={filePathOfTab(activePath) !== null && editabilityOf(activePath!).readOnly}
        onOpenLatest={handleOpenLatest}
        onShowSession={handleShowSession}
        onShowProblems={handleShowProblems}
        onReview={handleReview}
      />
      <CommandPalette
        actions={actions}
        canEdit={canEdit}
        editBlockedReason={data.workspace?.message ?? null}
        activeStepId={activeStepId}
        activeIsStoredFile={activeIsStoredFile}
        activeIsHandlersFile={activeIsHandlersFile}
        activeDirty={activeDirty}
        activeMovedOnServer={activeMovedOnServer}
        dirtyCount={unsavedCount}
        runBlockedReason={session.blockedReason}
        runLabel={runAction.intent.label}
        runEnabled={runAction.intent.kind !== 'busy'}
        canStartSession={commands.canStart}
        canStopSession={commands.canStop}
        canTriggerSession={commands.canTrigger}
      />
      <RunConfirmDialog confirm={runAction.confirm} />
      <DeployDialogHost />
      <QuickOpenDialog files={baseline} />
      {dialogs}
    </div>
  )

  return (
    <StepSyncProvider
      workflowId={workflowId}
      linkVersion={linkVersion}
      kind={fullData.workflow.kind === 'script' ? 'script' : 'workflow'}
      manifest={data.manifest}
      files={files}
      projectPaths={projectPaths}
      sourcePaths={stepSourceByNode}
      workflowFile={
        source.versionId === null
          ? null
          : fullData.workflow.kind === 'script'
            ? FUNCTION_MODULE_PATH
            : (source.primary ?? null)
      }
      versions={fullData.versions}
      graphVersionId={version?.id ?? null}
      codeVersionId={source.versionId ?? null}
    >
      <NodeEditProvider
        canEdit={canEdit}
        readOnlyReason={data.workspace?.message ?? null}
        saveNodeFields={projectFiles.saveNodeFields}
        saveNodeEdit={projectFiles.saveNodeEdit}
        saveTrigger={projectFiles.saveTrigger}
      >
        {view}
        <CodeTriggerSheet />
        <TriggerSaveDialog />
      </NodeEditProvider>
    </StepSyncProvider>
  )
}
