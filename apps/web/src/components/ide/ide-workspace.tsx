import { CodeNameSwitch } from '../name-switch/code-name-switch'
import { useCallback, useMemo, useRef, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { useBlocker } from '@tanstack/react-router'
import type { AssistantProposedChange } from '@awaitstep/ir'
import { actionToast, failureText } from '../../lib/action-toast'
import { createDraftUndo } from '../../lib/ide/draft-undo'
import { TESTING_REASON } from '../../lib/assistant/lay-proposal'
import { fileLabels } from '../../lib/ide/step-labels'
import { isOverlayToggle } from '../../lib/dashboard-paths'
import { useQueries } from '../../contexts/api-client-context'
import { AskSteppyProvider, type AskedCode } from '../../contexts/ask-steppy-context'
import { useMinWidth } from '../../hooks/use-min-width'
import { useProjectFiles } from '../../hooks/use-project-files'
import { useSearchActions } from '../../hooks/use-search-actions'
import { useSwitchView } from '../../hooks/use-switch-view'
import { missingNode as findMissingNode, type MissingNode } from '../../lib/ide/missing-node'
import { useWorkspaceActions } from '../../hooks/use-workspace-actions'
import { useHeldView } from '../../hooks/use-steppy-test'
import { useWorkspaceData } from '../../hooks/use-workspace-data'
import { useWorkspaceDraftSync, useWorkspaceLifecycle } from '../../hooks/use-workspace-lifecycle'
import { useWorkspaceSession } from '../../hooks/use-workspace-session'
import { useAssistantCodeStore } from '../../stores/assistant-code-store'
import { useIdeLayoutStore } from '../../stores/ide-layout-store'
import { useIdeStore } from '../../stores/ide-store'
import { EditorAssistant } from '../assistant/editor-assistant'
import { useEditorChat } from '../assistant/use-editor-chat'
import { IdeSkeleton } from './ide-skeleton'
import { NarrowWindowNotice } from './narrow-window-notice'
import { WorkspaceDialogs, WorkspaceUnsavedDialog } from './workspace-dialogs'
import { FileLabelsProvider } from './file-labels-context'
import { WorkspaceLayout } from './workspace-layout'
import { LoadFailure, UnsavedWorkflowNotice } from './workspace-notices'

interface IdeWorkspaceProps {
  workflowId: string
  versionParam?: string
  fileParam?: string
  /** The editor URL's `?chat=`: the Assistant's chat about the workflow. */
  chatParam?: string
}

/** Below this the editor, explorer and dock cannot all be usable at once. */
const MIN_WORKSPACE_WIDTH = 960

const BUILDING_MESSAGE = 'Steppy is building.'
const TESTING_MESSAGE = `${TESTING_REASON}.`
/** The chat sits over what the code editor itself opens, and clear of the dock unless too little is left. */
const CORNER_CLASS =
  'md:[--chat-bottom:min(var(--dock-height,0px)_+_20px,100%_-_300px)] md:bottom-[var(--chat-bottom)] md:right-5 md:z-[60] md:h-[min(560px,100%_-_var(--chat-bottom)_-_20px)]'

export function IdeWorkspace({
  workflowId,
  versionParam,
  fileParam,
  chatParam,
}: IdeWorkspaceProps) {
  if (workflowId === 'new') return <UnsavedWorkflowNotice />
  // Keyed so navigating between workflows remounts: tabs, drafts, reveal
  // targets and the hydrated canvas store never leak from one workflow into
  // the next.
  return (
    <Workspace
      key={workflowId}
      workflowId={workflowId}
      versionParam={versionParam}
      fileParam={fileParam}
      chatParam={chatParam}
    />
  )
}

/**
 * Every hook runs before the early returns below it, so what is on screen
 * (skeleton, notice, workspace) never changes the order they run in. The
 * cleanups of the effects inside them run in this order on unmount: see
 * `useWorkspaceLifecycle`.
 */
function Workspace({ workflowId, versionParam, fileParam, chatParam }: IdeWorkspaceProps) {
  const queries = useQueries()
  const assistant = useEditorChat({ workflowId, chatParam })
  useHeldView(workflowId, 'ide', assistant.testing)
  // What the person left unsaved comes back first: it goes before Steppy's changes.
  const [draftsBack, setDraftsBack] = useState(false)
  const data = useWorkspaceData(
    workflowId,
    versionParam,
    assistant.building ? BUILDING_MESSAGE : null,
    draftsBack ? assistant.proposed : null,
    assistant.testing ? TESTING_MESSAGE : null,
  )
  const { fullQuery, sourceQuery, fullData, source, baseline, files, unsavedCount } = data
  const activePath = useIdeStore((s) => s.activePath)
  const convertDialogOpen = useIdeStore((s) => s.dialog === 'convertHandlers')
  // What the conversion will do, shown before it is confirmed. Observed here,
  // above the early returns, so the plan survives the dialogs unmounting.
  const conversionPreview = useQuery({
    ...queries.workflows.handlerConversion(workflowId),
    enabled: convertDialogOpen,
  })
  // Panel groups read their default layout once at mount; later drags flow
  // back through setLayout, so subscribing would only cause re-renders.
  const [initialLayouts] = useState(() => useIdeLayoutStore.getState().layouts)

  const labels = useMemo(() => fileLabels(data.stepNames), [data.stepNames])
  // Toasts are written outside a render, by objects made once: they read the
  // labels shown now through the ref, as `useProjectFiles` reads its workflow.
  const labelsRef = useRef(labels)
  labelsRef.current = labels
  const nameOf = useCallback((path: string) => labelsRef.current.name(path), [])
  const draftUndo = useMemo(
    () =>
      createDraftUndo({
        getStore: useIdeStore.getState,
        notify: actionToast,
        nameOf,
      }),
    [nameOf],
  )

  // Only on the first load: a refetch that fails keeps the loaded source on
  // screen (and any drafts with it), as any other failed refetch does.
  const missingNode = useMemo(
    () =>
      source === undefined
        ? findMissingNode(sourceQuery.error, data.savedVersion?.doc.nodes)
        : null,
    [source, sourceQuery.error, data.savedVersion],
  )
  const switchView = useSwitchView(workflowId)
  const handleMissingNode = useCallback(
    (node: MissingNode) => {
      // Pinned only for a history version: a pinned current version opens
      // read-only once a newer one exists.
      const version = data.isHistorical ? versionParam : undefined
      // A marketplace node opens the marketplace over the canvas to install it.
      const open = node.kind === 'registry' ? ('marketplace' as const) : undefined
      void switchView('canvas', { version, node: node.nodeId, open })
    },
    [switchView, versionParam, data.isHistorical],
  )

  const restored = useWorkspaceDraftSync({
    workflowId,
    versionParam,
    loaded: data.loaded,
    isHistorical: data.isHistorical,
    canEdit: data.mayEdit,
    baseline,
    storedFiles: data.storedFiles,
  })
  if (restored !== draftsBack) setDraftsBack(restored)

  const searchActions = useSearchActions(files)
  const projectFiles = useProjectFiles({
    workflowId,
    nameOf,
    versionParam,
    target: fullData?.workflow.kind === 'script' ? 'script' : 'workflow',
    baseline,
    projectPaths: data.projectPaths,
    ownerOf: data.ownerOf,
    hasVersion: data.hasVersion,
    canEdit: data.canEdit,
    readOnlyMessage: data.workspace?.message ?? null,
    onShowImporters: searchActions.showImporters,
  })

  useWorkspaceLifecycle({
    workflowId,
    fileParam,
    fullData,
    savedVersion: data.savedVersion,
    isHistorical: data.isHistorical,
    editedDoc: data.editedDoc,
    fullError: fullQuery.error,
    sourceError: sourceQuery.error,
    missingNode,
    onMissingNode: handleMissingNode,
    source,
    baseline,
    ghostPaths: data.ghostPaths,
    draftUndo,
  })

  const hasUnsaved = unsavedCount > 0
  const wideEnough = useMinWidth(MIN_WORKSPACE_WIDTH)
  const blocker = useBlocker({
    // The chat opens over the code: nothing is left behind.
    shouldBlockFn: ({ current, next }) => hasUnsaved && !isOverlayToggle(current, next),
    enableBeforeUnload: () => hasUnsaved,
    withResolver: true,
  })

  // The file as the editor has it, drafts included: a quick test runs what
  // is on screen, not what was last saved. Keyed on this file's own text
  // rather than the whole map, so a keystroke in another tab does not hand
  // the dock a new object to re-render for.
  const activeSource = activePath === null ? null : (files.get(activePath)?.source ?? null)
  const activeFile = useMemo(
    () =>
      activePath !== null && activeSource !== null
        ? { path: activePath, source: activeSource }
        : null,
    [activePath, activeSource],
  )

  const session = useWorkspaceSession({
    workflowId,
    currentVersionId: fullData?.workflow.currentVersionId ?? null,
    graphHash: fullData?.graphHash ?? null,
    historical: data.isHistorical,
    storedHashes: data.storedHashes,
    activeFile,
    onSaveAll: projectFiles.saveAll,
    unsavedCount,
    canEdit: data.mayEdit,
    undecided: assistant.waiting,
    asked: assistant.asked,
  })

  const handlers = useWorkspaceActions({
    workflowId,
    nameOf,
    versionParam,
    wideEnough,
    canEdit: data.canEdit,
    readOnlyMessage: data.workspace?.message ?? null,
    baseline,
    files,
    dirty: data.shownDirty,
    fileOps: data.fileOps,
    storedPaths: data.storedPaths,
    editabilityOf: data.editabilityOf,
    ownerOf: data.ownerOf,
    projectFiles,
    searchActions,
    draftUndo,
    sessionActions: session.actions,
  })

  function handleShowChange({ kind, ref }: AssistantProposedChange) {
    if (kind === 'file') {
      useIdeStore.getState().openFile(ref)
    } else {
      useIdeStore.getState().selectNode(ref)
      const path = data.stepSourceByNode.get(ref)
      if (path) useIdeStore.getState().openFile(path)
    }
  }

  // About the code as it is on screen: an older version is not what Steppy reads.
  const canAsk = assistant.onOpen !== null && !data.isHistorical

  function handleAskSteppy(code: AskedCode) {
    const nodeId = data.nodeByStepSource.get(code.path)
    useAssistantCodeStore.getState().add(workflowId, {
      ...code,
      name: labels.title(code.path),
      ...(nodeId && { nodeId }),
    })
    if (!assistant.open) assistant.onOpen?.()
  }

  // A save that was refused, in whole or in part, keeps the message back.
  async function handleSaveForChat() {
    return (await projectFiles.saveAll()) >= unsavedCount
  }

  function handleOpenNodeCode(nodeId: string) {
    useIdeStore.getState().selectNode(nodeId)
    const path = data.stepSourceByNode.get(nodeId)
    if (path) useIdeStore.getState().openFile(path)
  }

  if (fullQuery.isPending) return <IdeSkeleton />
  if (!fullData) {
    return (
      <LoadFailure
        workflowId={workflowId}
        message={failureText(fullQuery.error, 'Reload to try again.')}
      />
    )
  }
  // Switching to the canvas for a node it can't build: no failure page meanwhile.
  if (sourceQuery.isPending || missingNode) return <IdeSkeleton />
  if (!source || !data.workspace) {
    return (
      <LoadFailure
        workflowId={workflowId}
        message={failureText(sourceQuery.error, 'Reload to try again.')}
      />
    )
  }

  // Shown in the narrow-window notice too: the blocker still guards unsaved
  // drafts there, and a blocked navigation with no dialog is a dead end.
  const unsavedDialog = (
    <WorkspaceUnsavedDialog
      blocker={blocker}
      dirtyCount={unsavedCount}
      canEdit={data.canEdit}
      wideEnough={wideEnough}
      saving={projectFiles.busy}
      saveAll={projectFiles.saveAll}
    />
  )
  if (!wideEnough) {
    return (
      <>
        <NarrowWindowNotice onOpenCanvas={handlers.handleOpenCanvas} onBack={handlers.handleBack} />
        {unsavedDialog}
      </>
    )
  }

  return (
    <FileLabelsProvider value={labels}>
      <AskSteppyProvider value={canAsk ? handleAskSteppy : null}>
        <WorkspaceLayout
          workflowId={workflowId}
          fullData={fullData}
          version={fullData.version}
          source={source}
          data={data}
          session={session}
          handlers={handlers}
          projectFiles={projectFiles}
          activeFile={activeFile}
          // Pinned only while actually reading an older version. Otherwise it names
          // whichever version is current right now, and the canvas would open that
          // one read-only the moment anything creates a newer one.
          linkVersion={data.isHistorical ? versionParam : undefined}
          initialLayouts={initialLayouts}
          testing={assistant.testing}
          toReview={assistant.waiting ? { onOpen: assistant.onOpen } : undefined}
          assistant={
            <EditorAssistant
              assistant={assistant}
              workflowId={workflowId}
              unsaved={hasUnsaved}
              onSave={handleSaveForChat}
              onShow={handleShowChange}
              buttonClassName="bottom-[calc(var(--dock-height,0px)+20px)] right-5 z-20"
              cornerClassName={CORNER_CLASS}
            />
          }
          notice={
            <CodeNameSwitch
              workflowId={workflowId}
              // Not on an older version, nor while Steppy works or its changes wait.
              allowed={data.canEdit && !data.isHistorical && !assistant.waiting}
              onBeforeSwitch={hasUnsaved ? handleSaveForChat : undefined}
              onOpenNode={handleOpenNodeCode}
            />
          }
          dialogs={
            <>
              <WorkspaceDialogs
                storedPaths={data.storedPaths}
                projectFiles={projectFiles}
                conversionPreview={conversionPreview}
              />
              {unsavedDialog}
            </>
          }
        />
      </AskSteppyProvider>
    </FileLabelsProvider>
  )
}
