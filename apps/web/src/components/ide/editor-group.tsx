import { Suspense, useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import type { editor } from 'monaco-editor'
import type { GeneratedFile } from '@awaitstep/codegen'
import { useShallow } from 'zustand/react/shallow'
import type { ChangedFile } from '../../lib/assistant/lay-proposal'
import type { Editability } from '../../lib/ide/editability'
import { fileLanguage } from '../../lib/ide/file-tree'
import { compareTabPath, filePathOfTab, tabKind } from '../../lib/ide/tabs'
import { configureMonaco, parseWorkflowModelPath, workflowModelPath } from '../../lib/monaco/setup'
import { useMonacoTheme } from '../../lib/monaco/theme'
import { useAskSteppyAction } from '../../hooks/use-ask-steppy-action'
import { useProjectLanguageService } from '../../hooks/use-project-language-service'
import { IDE_EDITOR_OPTIONS, IDE_READONLY_EDITOR_OPTIONS } from '../../lib/monaco/options'
import { useWorkflowTypeContext } from '../../lib/monaco/use-workflow-type-context'
import { searchSeedOf } from '../../lib/ide/editor-seed'
import { useIdeStore } from '../../stores/ide-store'
import { DiffPane } from './diff-pane'
import { EditorPlaceholder } from './editor-placeholder'
import { CompareView } from './compare-view'
import { EditorFileBanner } from './editor-file-banner'
import { LibraryFileBanner } from './library-file-banner'
import type { BundledLibraryModule } from '../../lib/api-client'
import {
  EmptyFileHint,
  FetchSkippedBanner,
  ScheduleBanner,
  TriggerEntryBanner,
} from './new-file-notices'
import { CodeTriggerChangesBanner } from '../trigger/trigger-changes-banner'
import { HANDLER_FETCH_PATH, HANDLER_SCHEDULED_PATH } from '@awaitstep/ir'
import { importSpecifier } from '../../lib/ide/project'
import { FileStateBanner } from './file-state-banner'
import { GraphConflictBanner } from './graph-conflict-banner'
import type { ReviewBindings } from './review-bindings'
import { ReviewView } from './review-view'
import { EditorTabs } from './editor-tabs'
import { RestoredDraftsBanner } from './restored-drafts-banner'
import { RunButton, type RunButtonProps } from './run-button'
import { StepSettingsButton } from './step-settings-button'
import { MonacoEditor } from '../../lib/monaco/runtime'

function noop() {}

interface EditorGroupProps {
  workflowId: string
  /** Baseline with drafts laid over it — what the editor shows. */
  files: ReadonlyMap<string, GeneratedFile>
  dirty: ReadonlySet<string>
  editabilityOf: (path: string) => Editability
  /** Files Steppy would change, each with its saved text; null while none show. */
  changedFiles?: ReadonlyMap<string, ChangedFile> | null
  /** Library modules' files in the bundle, each with its module. */
  libraryFiles?: ReadonlyMap<string, BundledLibraryModule>
  onChange: (path: string, source: string) => void
  /** Drops one file's unsaved edits (the tab menu's Revert file). */
  onRevertFile: (path: string) => void
  /** Files that come from legacy settings and are not stored yet. */
  virtualPaths: ReadonlySet<string>
  /** The workspace is showing an older version. */
  historical: boolean
  onOpenLatest: () => void
  onSaveAsFile: (path: string) => void
  onConvertHandlers: () => void
  onOpenCanvas: () => void
  /** `handlers/scheduled.ts` is open with no schedule behind it. */
  scheduleMissing: boolean
  /** Runs from AwaitStep don't reach `handlers/fetch.ts`: no deploy has a URL of its own. */
  fetchSkipped?: boolean
  /** Test step; null where the open file is not a step that runs on its own. */
  run: RunButtonProps | null
  /** The Unsaved changes and Compare tabs, and the banners about outside changes. */
  review: ReviewBindings
  /** A line about the whole workflow, under the tabs. */
  notice?: ReactNode
}

export function EditorGroup({
  workflowId,
  files,
  dirty,
  editabilityOf,
  changedFiles = null,
  libraryFiles,
  onChange,
  onRevertFile,
  virtualPaths,
  historical,
  onOpenLatest,
  onSaveAsFile,
  onConvertHandlers,
  onOpenCanvas,
  scheduleMissing,
  fetchSkipped = false,
  run,
  review,
  notice,
}: EditorGroupProps) {
  useWorkflowTypeContext()
  // The whole project is one TypeScript program (a model per file, the
  // workflow root, the tsconfig's switches), with "Cannot find module"
  // reported once type acquisition has handled every npm package in view.
  useProjectLanguageService(workflowId, files, { reportUnresolvedImports: true })
  const monacoTheme = useMonacoTheme()
  const {
    activePath,
    reveal,
    clearReveal,
    focusRequested,
    consumeEditorFocus,
    setCursor,
    setEditorHandle,
  } = useIdeStore(
    useShallow((s) => ({
      activePath: s.activePath,
      reveal: s.reveal,
      focusRequested: s.editorFocusRequested,
      consumeEditorFocus: s.consumeEditorFocus,
      clearReveal: s.clearReveal,
      setCursor: s.setCursor,
      setEditorHandle: s.setEditorHandle,
    })),
  )
  const editorRef = useRef<editor.IStandaloneCodeEditor | null>(null)
  const [mounted, setMounted] = useState<editor.IStandaloneCodeEditor | null>(null)
  useAskSteppyAction(mounted, shownPath)

  /** The file whose model the editor holds right now. */
  function shownPath(): string | undefined {
    const model = editorRef.current?.getModel()
    return model ? parseWorkflowModelPath(model.uri.toString())?.file : undefined
  }

  // The review and Compare tabs are not files: they have no model here.
  const activeFilePath = filePathOfTab(activePath)
  const activeFile = activeFilePath ? files.get(activeFilePath) : undefined
  const editability = activeFilePath ? editabilityOf(activeFilePath) : null
  const activeLibraryModule = activeFilePath ? libraryFiles?.get(activeFilePath) : undefined
  const activeChange = activeFilePath ? changedFiles?.get(activeFilePath) : undefined
  const activeKind = activePath ? tabKind(activePath) : null

  // A reveal lands once the editor shows the requested file and the wrapper
  // is done with it: right away if it already does, otherwise after the swap.
  // The wrapper swaps models and then restores the file's saved view state
  // (its last cursor and scroll), which would overwrite the reveal if it
  // landed first; see `handleMount` for how the swap is waited out.
  const applyReveal = useCallback(() => {
    const instance = editorRef.current
    const target = useIdeStore.getState().reveal
    if (!instance || !target) return
    const model = instance.getModel()
    if (!model || parseWorkflowModelPath(model.uri.toString())?.file !== target.path) return
    // The range, not just the line: a match far along a long line scrolls
    // sideways into view.
    instance.revealRangeInCenter({
      startLineNumber: target.line,
      startColumn: target.column,
      endLineNumber: target.line,
      endColumn: target.endColumn ?? target.column,
    })
    if (target.endColumn !== undefined) {
      // A search hit: select the match so the next keystroke replaces it.
      instance.setSelection({
        startLineNumber: target.line,
        startColumn: target.column,
        endLineNumber: target.line,
        endColumn: target.endColumn,
      })
    } else {
      instance.setPosition({ lineNumber: target.line, column: target.column })
    }
    instance.focus()
    clearReveal()
  }, [clearReveal])

  // Child effects run first, so by the time this runs for a new file the
  // wrapper has swapped models and restored that file's view state.
  useEffect(() => {
    if (reveal) applyReveal()
  }, [reveal, activePath, applyReveal])

  // A request to focus lands once the editor holds the active file's model,
  // like a reveal: the editor mounted for it a moment ago, or is swapping to it.
  const applyFocus = useCallback(() => {
    const instance = editorRef.current
    const { editorFocusRequested, activePath: active } = useIdeStore.getState()
    const wanted = filePathOfTab(active)
    if (!instance || !editorFocusRequested || wanted === null) return
    const model = instance.getModel()
    if (!model || parseWorkflowModelPath(model.uri.toString())?.file !== wanted) return
    instance.focus()
    consumeEditorFocus()
  }, [consumeEditorFocus])

  useEffect(() => {
    if (!focusRequested) return
    // Moved to a tab with no file editor before it could land: drop it, or it
    // would take the keyboard at some later, unrelated moment.
    if (filePathOfTab(activePath) === null) consumeEditorFocus()
    else applyFocus()
  }, [focusRequested, activePath, applyFocus, consumeEditorFocus])

  function handleMount(instance: editor.IStandaloneCodeEditor) {
    editorRef.current = instance
    setMounted(instance)
    instance.onDidChangeCursorPosition((event) => {
      setCursor({ line: event.position.lineNumber, column: event.position.column })
    })
    setEditorHandle({
      focus: () => instance.focus(),
      trigger: (actionId) => void instance.getAction(actionId)?.run(),
      searchSeed: (ignoreFocus) => searchSeedOf(instance, ignoreFocus),
    })
    // Switching models fires no cursor event, so read the caret afresh.
    function syncCursor() {
      const position = instance.getPosition()
      if (position) setCursor({ line: position.lineNumber, column: position.column })
    }
    instance.onDidChangeModel(() => {
      syncCursor()
      // This fires inside the wrapper's `setModel`, before it restores the
      // file's old view state. A microtask lands after both.
      queueMicrotask(() => {
        syncCursor()
        applyReveal()
        applyFocus()
      })
    })
    instance.onDidDispose(() => {
      setEditorHandle(null)
      setMounted((now) => (now === instance ? null : now))
    })
    syncCursor()
    applyReveal()
    applyFocus()
  }

  // The file is the one whose model the editor holds right now — not the
  // active file of the render that registered this handler, which is one
  // render behind while the wrapper switches models. Edits that reach a
  // read-only file can only be the wrapper's own writes and are ignored.
  function handleChange(value: string | undefined) {
    const path = shownPath()
    if (!path || editabilityOf(path).readOnly) return
    onChange(path, value ?? '')
  }

  return (
    <div className="flex h-full min-h-0 flex-col">
      <RestoredDraftsBanner onCompare={review.onCompare} />
      <GraphConflictBanner bindings={review} />
      <CodeTriggerChangesBanner />
      <div className="flex shrink-0 items-stretch border-b border-border bg-card">
        <div className="min-w-0 flex-1">
          <EditorTabs files={files} dirty={dirty} onRevertFile={onRevertFile} />
        </div>
        <div className="flex shrink-0 items-center gap-1 px-2">
          <StepSettingsButton />
          {run && <RunButton {...run} />}
        </div>
      </div>
      {notice}
      {activeLibraryModule && activeFile && (
        <LibraryFileBanner path={activeFile.path} module={activeLibraryModule} />
      )}
      {activeFile && editability && !activeLibraryModule && (
        <EditorFileBanner
          path={activeFile.path}
          editability={editability}
          isVirtual={virtualPaths.has(activeFile.path)}
          historical={historical}
          onOpenLatest={onOpenLatest}
          onSaveAsFile={onSaveAsFile}
          onConvertHandlers={onConvertHandlers}
          onOpenCanvas={onOpenCanvas}
        />
      )}
      {activeFile &&
        editability &&
        !editability.readOnly &&
        scheduleMissing &&
        activeFile.path === HANDLER_SCHEDULED_PATH && (
          <ScheduleBanner onOpenCanvas={onOpenCanvas} />
        )}
      {activeFile && editability && !editability.readOnly && (
        <TriggerEntryBanner path={activeFile.path} source={activeFile.source} />
      )}
      {activeFile && fetchSkipped && activeFile.path === HANDLER_FETCH_PATH && (
        <FetchSkippedBanner />
      )}
      {activeFile && <FileStateBanner path={activeFile.path} bindings={review} />}
      <div className="relative min-h-0 flex-1">
        {activeKind === 'file' &&
          activeFile &&
          editability &&
          !editability.readOnly &&
          activeFile.source === '' &&
          importSpecifier(activeFile.path) && <EmptyFileHint path={activeFile.path} />}
        {activeKind === 'review' ? (
          <ReviewView bindings={review} />
        ) : activeKind === 'compare' && activePath ? (
          <CompareView key={activePath} path={compareTabPath(activePath)!} bindings={review} />
        ) : activeFile && activeChange ? (
          <DiffPane
            // What it shows against changes as others save under it.
            key={`${activeFile.path}:${activeChange.before}`}
            workflowId={workflowId}
            path={activeFile.path}
            original={activeChange.before}
            originalKind="before"
            modified={activeFile.source}
            readOnly
            autoFocus={false}
            sideBySide={false}
            onChange={noop}
            onApi={noop}
            onChangeCount={noop}
          />
        ) : activeFile && editability ? (
          <Suspense fallback={<div className="h-full bg-editor" />}>
            <MonacoEditor
              height="100%"
              path={workflowModelPath(workflowId, activeFile.path)}
              language={fileLanguage(activeFile.path)}
              // Only for a model that does not exist yet; the workspace owns
              // model text (sync + drafts). A `value` prop would let the
              // wrapper write into whichever model it holds mid-switch.
              defaultValue={activeFile.source}
              theme={monacoTheme}
              options={editability.readOnly ? IDE_READONLY_EDITOR_OPTIONS : IDE_EDITOR_OPTIONS}
              // The workspace owns the models: closing the last tab must not
              // drop the file from the type program.
              keepCurrentModel
              beforeMount={configureMonaco}
              onMount={handleMount}
              onChange={handleChange}
            />
          </Suspense>
        ) : (
          <EditorPlaceholder />
        )}
      </div>
    </div>
  )
}
