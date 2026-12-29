import { useMemo } from 'react'
import { useQuery } from '@tanstack/react-query'
import type { AssistantProposedDraft } from '@awaitstep/ir'
import { DECIDE_TO_EDIT, layFiles, layGraph, textsBefore } from '../lib/assistant/lay-proposal'
import { dirtyPaths } from '../lib/ide/drafts'
import { countBySeverity, diagnosticProblems, groupProblems } from '../lib/ide/problems'
import { VIEW_ONLY_MESSAGE, fileEditability, workspaceEditability } from '../lib/ide/editability'
import { useEditorAccess } from '../contexts/editor-scope-context'
import { buildFileTree } from '../lib/ide/file-tree'
import {
  loadVersionDocument,
  stepCollisionProblems,
  stepSources,
  type StepSources,
} from '../lib/ide/node-source'
import {
  fileOwner,
  projectUsage,
  splitWorkspaceFiles,
  libraryFilesOf,
  storedFiles as storedOf,
  virtualSeedFiles,
} from '../lib/ide/project'
import { applyFileOps, newFilePaths, vacatedPaths, type PendingFileOp } from '../lib/ide/file-ops'
import { editedVersion, pendingNodeIds, pendingStepPaths, waitingOps } from '../lib/ide/graph-ops'
import { formatClock } from '../lib/ide/session-log'
import { deriveReadOnlyState } from '../lib/hydrate-workflow'
import type { BundledLibraryModule, SourceFile } from '../lib/api-client'
import { useApiReady, useQueries } from '../contexts/api-client-context'
import { useIdeStore } from '../stores/ide-store'
import { useDraftOverlay } from './use-draft-overlay'
import { useUnsavedLibraryModules } from './use-unsaved-library-modules'
import {
  libraryRoots,
  withEditorLibrary,
  withEditorLibraryDiagnostics,
} from '../lib/ide/unsaved-library'
import { useWorkspaceProblems } from './use-workspace-problems'
import { usePendingGenerated } from './use-pending-generated'
import { withPendingGenerated } from '../lib/ide/pending-generated'
import { saveCheck, saveErrors } from '../lib/ide/save-check'

const EMPTY_FILES: ReadonlyMap<string, SourceFile> = new Map()
const NO_MODULES: readonly BundledLibraryModule[] = []
const NO_FILE_OPS: readonly PendingFileOp[] = []
const PENDING_GENERATED_MESSAGE =
  'Generated from the graph, with your unsaved changes. Save to keep them.'
const NO_STEPS: StepSources = {
  files: [],
  byNode: new Map(),
  byPath: new Map(),
  collisions: [],
  names: { labels: new Map(), stepNames: new Map(), taken: new Set() },
}

/**
 * What the code workspace shows, derived from the two queries and the open
 * drafts: which files exist, which are project-owned, dirty, virtual or
 * deleted outside, how they are laid out, and the problem lists.
 */
export function useWorkspaceData(
  workflowId: string,
  versionParam: string | undefined,
  /** What Steppy does with the workflow now, for which its files wait. */
  busyMessage: string | null = null,
  /** Steppy's changes, shown over the workflow until they are decided. */
  proposal: AssistantProposedDraft | null = null,
  /** Said while Steppy tests the workflow: until it is done nothing in it is changed or saved. */
  testingMessage: string | null = null,
) {
  const queries = useQueries()
  const ready = useApiReady()
  const fullQuery = useQuery({
    ...queries.workflows.full(workflowId, versionParam),
    enabled: ready,
  })
  const sourceQuery = useQuery({
    ...queries.workflows.source(workflowId, versionParam),
    enabled: ready,
  })
  const mainFull = fullQuery.data
  const mainSource = sourceQuery.data
  // The files come from the source, the step sources from the version: the
  // baseline waits for both, so nothing downstream (draft restore, tab
  // pruning) ever judges a step file against a baseline that lacks it.
  const loaded = mainSource !== undefined && mainFull !== undefined
  const drafts = useIdeStore((s) => s.drafts)
  const graphOps = useIdeStore((s) => s.graphOps)
  const fileOps = useIdeStore((s) => s.fileOps)
  const { isReadOnly: isHistorical, readOnlyVersion } = deriveReadOnlyState(
    versionParam,
    mainFull?.workflow.currentVersionId,
    mainFull?.versions,
  )
  // The person's own unsaved edits stay on screen: then nothing is laid over.
  const ownEdits = graphOps.length > 0 || fileOps.length > 0 || Object.keys(drafts).length > 0
  const proposed = ownEdits || isHistorical ? null : proposal
  const fullData = useMemo(
    () => (mainFull && proposed ? layGraph(mainFull, proposed) : mainFull),
    [mainFull, proposed],
  )
  const source = useMemo(
    () => (mainSource && proposed ? layFiles(mainSource, proposed) : mainSource),
    [mainSource, proposed],
  )
  // The stored project files only: what the file routes know, hashed.
  const storedFiles = useMemo(
    () => (mainSource ? storedOf(mainSource.files) : new Map<string, SourceFile>()),
    [mainSource],
  )
  const storedHashes = useMemo(
    () => Object.fromEntries([...storedFiles.values()].map((f) => [f.path, f.hash!])),
    [storedFiles],
  )

  const access = useEditorAccess()
  const workspace = useMemo(
    () =>
      source
        ? workspaceEditability({
            historical: isHistorical,
            roleRefusal: access.canEdit ? null : (access.reason ?? VIEW_ONLY_MESSAGE),
          })
        : null,
    [source, isHistorical, access.canEdit, access.reason],
  )
  /** The person may edit it, once nothing of Steppy's shows over it. */
  const mayEdit = workspace !== null && !workspace.readOnly
  const canEdit = mayEdit && proposed === null

  // Ownership comes from the two responses: a file with a hash is
  // project-owned (the hash is its write precondition), a step node's code
  // is a step source (saved through the version), the rest is generated.
  // Legacy settings surface as virtual files to adopt.
  const storedPaths = useMemo(() => new Set(source ? storedOf(source.files).keys() : []), [source])
  const mainVersion = useMemo(() => loadVersionDocument(mainFull), [mainFull])
  const savedVersion = useMemo(
    () => (fullData === mainFull ? mainVersion : loadVersionDocument(fullData)),
    [fullData, mainFull, mainVersion],
  )
  // The loaded version with Code's pending graph edits replayed: what the
  // step files, Steps list, inspector and map show. An older version never
  // holds any (edits are refused there).
  const version = useMemo(
    () =>
      savedVersion && !isHistorical ? editedVersion(savedVersion, graphOps).version : savedVersion,
    [savedVersion, isHistorical, graphOps],
  )
  // The generated code as the pending edits would make it, so workflow.ts
  // shows them before Save. An older version never holds any.
  const pendingCode = usePendingGenerated({
    saved: isHistorical ? null : (mainVersion?.doc ?? null),
    edited: isHistorical ? null : (version?.doc ?? null),
    kind: fullData?.workflow.kind === 'script' ? 'script' : 'workflow',
    sourceLagging:
      source !== undefined && fullData?.version != null && source.versionId !== fullData.version.id,
  })
  const pendingNodes = useMemo(() => pendingNodeIds(graphOps), [graphOps])
  // The edits a save would write: the list Unsaved changes shows.
  const waitingGraphOps = useMemo(() => waitingOps(graphOps), [graphOps])
  const steps = useMemo(
    () => (version ? stepSources(version.doc, storedPaths) : NO_STEPS),
    [version, storedPaths],
  )
  // Each file Steppy would change, with the saved text its changes show against.
  const changedFiles = useMemo(
    () => (proposed ? textsBefore(proposed, steps, mainVersion?.doc ?? null, storedFiles) : null),
    [proposed, steps, mainVersion, storedFiles],
  )
  const stepPaths = useMemo(() => new Set(steps.files.map((f) => f.path)), [steps])
  // Node → its editable source, for the nodes that have one here: a step
  // whose path another step or a stored file holds is left out, so nothing
  // downstream can open the wrong file for it.
  const stepSourceByNode = useMemo(
    () => new Map([...steps.byNode].map(([nodeId, file]) => [nodeId, file.path])),
    [steps],
  )
  const seeds = useMemo(
    () => (canEdit && fullData ? virtualSeedFiles(fullData.workflow, storedPaths) : []),
    [canEdit, fullData, storedPaths],
  )
  // The project files as Code shows them: a pending delete or rename has
  // freed its old path, and new or renamed files are the project's own. An
  // older version never holds pending changes.
  const shownFileOps = isHistorical ? NO_FILE_OPS : fileOps
  const shownStoredPaths = useMemo(() => {
    if (shownFileOps.length === 0) return storedPaths
    const vacated = vacatedPaths(shownFileOps)
    return new Set([
      ...[...storedPaths].filter((path) => !vacated.has(path)),
      ...newFilePaths(shownFileOps),
    ])
  }, [storedPaths, shownFileOps])
  const savedProjectPaths = useMemo(
    () => new Set([...shownStoredPaths, ...seeds.map((f) => f.path), ...stepPaths]),
    [shownStoredPaths, seeds, stepPaths],
  )
  const virtualPaths = useMemo(() => new Set(seeds.map((f) => f.path)), [seeds])

  const savedFiles = useMemo(() => {
    if (!source || !loaded) return EMPTY_FILES
    const loadedFiles = new Map<string, SourceFile>(source.files.map((file) => [file.path, file]))
    const owned = new Set([...storedPaths, ...seeds.map((seed) => seed.path)])
    const map = new Map(withPendingGenerated(loadedFiles, pendingCode, owned))
    for (const seed of seeds) if (!map.has(seed.path)) map.set(seed.path, seed)
    // A step's module is emitted at the step's own path, so the bundle has a
    // generated copy there: the editable source replaces it. (A stored file
    // at that path is a collision, and `stepSources` leaves the step out.)
    for (const step of steps.files) map.set(step.path, step)
    return applyFileOps(map, shownFileOps)
  }, [source, loaded, seeds, steps, shownFileOps, pendingCode, storedPaths])
  // While the edited code imports a module the saved code does not, the
  // Library comes from the editor's own resolve of the edited imports (as the
  // next deploy would bundle them): the import resolves before the save.
  const roots = useMemo(
    () => libraryRoots(savedFiles, drafts, savedProjectPaths),
    [savedFiles, drafts, savedProjectPaths],
  )
  const editedLibrary = useUnsavedLibraryModules(workflowId, roots, canEdit)
  const baseline = useMemo(
    () =>
      editedLibrary
        ? withEditorLibrary(
            savedFiles,
            source?.library ?? NO_MODULES,
            editedLibrary,
            savedProjectPaths,
          )
        : savedFiles,
    [savedFiles, source, editedLibrary, savedProjectPaths],
  )
  const { files, projectPaths, ghostPaths } = useDraftOverlay(baseline, drafts, savedProjectPaths)
  // Stored files only (neither a virtual seed nor a step source is counted by
  // the server); it changes when files do, not with every keystroke.
  const usage = useMemo(() => projectUsage(storedFiles.values()), [storedFiles])
  const dirty = useMemo(() => new Set(dirtyPaths(baseline, drafts)), [baseline, drafts])
  // A pending node's step file is new: nothing saved stands behind it, so its
  // tab and row show the unsaved dot. Its Add is what a save writes, so it is
  // counted once, as a graph edit, not again as a file.
  const newStepPaths = useMemo(
    () => new Set(pendingStepPaths(graphOps).filter((path) => baseline.has(path))),
    [graphOps, baseline],
  )
  // New and renamed files have nothing saved at their path yet.
  const newFiles = useMemo(() => newFilePaths(shownFileOps), [shownFileOps])
  const shownDirty = useMemo(
    () =>
      newStepPaths.size === 0 && newFiles.length === 0
        ? dirty
        : new Set([...dirty, ...newStepPaths, ...newFiles]),
    [dirty, newStepPaths, newFiles],
  )
  // What Save would write: files with unsaved text, each new or renamed file
  // once (its text included), each pending delete, each pending graph edit.
  const pendingDeletes = shownFileOps.filter((op) => op.kind === 'delete').length
  const unsavedCount =
    new Set([...dirty, ...newFiles]).size + pendingDeletes + waitingGraphOps.length
  // Trees only depend on which files exist, so a keystroke never rebuilds them.
  // The Library modules the bundle carries, by file: read-only here.
  const libraryFiles = useMemo(
    () => libraryFilesOf(baseline.keys(), editedLibrary?.modules ?? source?.library ?? []),
    [baseline, source, editedLibrary],
  )
  const libraryPaths = useMemo(() => new Set(libraryFiles.keys()), [libraryFiles])
  const trees = useMemo(() => {
    const split = splitWorkspaceFiles(baseline.values(), projectPaths, libraryPaths)
    return {
      project: buildFileTree(split.project, steps.names.labels),
      library: buildFileTree(split.library),
      generated: buildFileTree(split.generated),
    }
  }, [baseline, projectPaths, libraryPaths, steps])

  // One problem list for the dock and the status bar: server findings first,
  // since they explain the editor markers after them. A step whose path is
  // taken (by another step or a stored file) is reported there too.
  const markers = useWorkspaceProblems(workflowId)
  // What a Save would refuse on (the canvas's own check), on the graph as
  // Code shows it, so it is listed before Save rather than only on it.
  const saveIssues = useMemo(
    () => (version && !isHistorical ? saveErrors(saveCheck(version.doc)) : []),
    [version, isHistorical],
  )
  const savedProblems = useMemo(() => {
    const server = diagnosticProblems(
      withEditorLibraryDiagnostics(source?.diagnostics ?? [], editedLibrary),
    )
    // The server words some of the same checks its own way (a cycle, a node
    // not connected, a name clash): where it already reports on a node (or
    // on the graph), its finding stands and the save check's isn't repeated.
    const reported = new Set(
      server.filter((problem) => problem.source === 'workflow').map((p) => p.nodeId ?? ''),
    )
    const unsaved = saveIssues
      .filter((issue) => !reported.has(issue.nodeId ?? ''))
      .map((issue) => ({
        message: issue.nodeName ? `${issue.nodeName}: ${issue.message}` : issue.message,
        nodeId: issue.nodeId,
      }))
      .map((issue) => ({
        file: '',
        line: 1,
        column: 1,
        endLine: 1,
        endColumn: 1,
        message: issue.message,
        severity: 'error' as const,
        source: 'workflow' as const,
        ...(issue.nodeId !== null && { nodeId: issue.nodeId }),
      }))
    return [...server, ...unsaved, ...stepCollisionProblems(steps.collisions)]
  }, [source, steps, saveIssues, editedLibrary])
  const problemGroups = useMemo(
    () => groupProblems(markers, savedProblems, dirty, (nodeId) => stepSourceByNode.get(nodeId)),
    [markers, savedProblems, dirty, stepSourceByNode],
  )
  // The status bar counts both groups, as the dock does.
  const problemCounts = countBySeverity([...savedProblems, ...markers])
  const savedAt = sourceQuery.dataUpdatedAt
    ? formatClock(new Date(sourceQuery.dataUpdatedAt).toISOString())
    : null

  const ownerOf = useMemo(
    () => (path: string) => fileOwner(path, { projectPaths, storedPaths, libraryPaths }),
    [projectPaths, storedPaths, libraryPaths],
  )

  function editabilityOf(path: string) {
    const owner = ownerOf(path)
    if (owner === 'generated' && !proposed && pendingCode?.changed.has(path)) {
      return { readOnly: true, message: PENDING_GENERATED_MESSAGE }
    }
    if (testingMessage && mayEdit && owner !== 'generated' && owner !== 'library') {
      return { readOnly: true, message: testingMessage }
    }
    if (proposed && mayEdit && owner !== 'generated' && owner !== 'library') {
      return { readOnly: true, message: DECIDE_TO_EDIT }
    }
    if (busyMessage && canEdit && owner !== 'generated' && owner !== 'library') {
      return { readOnly: true, message: busyMessage }
    }
    return fileEditability(owner, workspace ?? { readOnly: true, message: null })
  }

  const heldBy = testingMessage ?? (proposed ? DECIDE_TO_EDIT : null)

  return {
    /** Step file → its node. */
    nodeByStepSource: steps.byPath,
    fullQuery,
    sourceQuery,
    fullData,
    source,
    loaded,
    hasVersion: !!fullData?.version,
    savedVersion,
    editedDoc: version?.doc ?? null,
    /** Which module each node is in: the edited bundle's while graph edits are pending. */
    manifest: pendingCode?.manifest ?? source?.manifest ?? null,
    fileOps: shownFileOps,
    pendingNodes,
    unsavedCount,
    shownDirty,
    isHistorical,
    readOnlyVersion,
    storedFiles,
    storedHashes,
    workspace: heldBy && mayEdit ? { readOnly: true, message: heldBy } : workspace,
    canEdit: canEdit && testingMessage === null,
    mayEdit,
    /** Steppy's changes, while the workspace shows them. */
    proposed,
    changedFiles,
    storedPaths: shownStoredPaths,
    virtualPaths,
    stepPaths,
    stepSourceByNode,
    /** The names step files show under, from their steps' names. */
    stepNames: steps.names,
    baseline,
    files,
    projectPaths,
    ghostPaths,
    usage,
    dirty,
    trees,
    libraryFiles,
    libraryPaths,
    problemGroups,
    problemCounts,
    savedAt,
    ownerOf,
    editabilityOf,
  }
}

export type WorkspaceData = ReturnType<typeof useWorkspaceData>
