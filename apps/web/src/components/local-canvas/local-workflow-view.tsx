import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { flushSync } from 'react-dom'
import { flushPendingEdits } from '../../lib/pending-edits'
import { setLeaveGuard } from '../../lib/local-canvas/address'
import { keepPreviousData, useQuery, useQueryClient } from '@tanstack/react-query'
import { ReactFlowProvider } from '@xyflow/react'
import type { LocalCanvasState } from '@awaitstep/ir'
import { NodeRegistryProvider } from '../../contexts/node-registry-context'
import {
  editLocalNode,
  localCanvasKeys,
  moveLocalNode,
  readLocalWorkflow,
} from '../../lib/local-canvas/api'
import {
  afterEditSave,
  clashing,
  inputsOf,
  unsavedEdits,
  withEdits,
  type NodeEdits,
} from '../../lib/local-canvas/edits'
import { afterSave, unsavedMoves, type Place } from '../../lib/local-canvas/moves'
import { ConfirmDialog } from '../ui/confirm-dialog'
import { UnsavedChangesDialog } from '../workflows/unsaved-changes-dialog'
import { LocalCanvasView } from './local-canvas-view'
import { LocalTopBar } from './local-top-bar'

interface LocalWorkflowViewProps {
  /** The workflow's folder, from the folder the workflows are kept in. */
  path: string
  /** Whether the program serving the page is still there. */
  connected: boolean
  /** The files that last changed on disk, and a count that moves with every change. */
  changed: { files: string[]; at: number }
  onBack?: () => void
}

function onFullScreenChange(listener: () => void) {
  document.addEventListener('fullscreenchange', listener)
  return () => document.removeEventListener('fullscreenchange', listener)
}
const LAYOUT_FILE = 'layout.json'
const isFullScreen = () => document.fullscreenElement !== null

/** The file a broken folder should be fixed in: the first one its problems name. */
function brokenFile(state: LocalCanvasState): string {
  return state.findings.find((finding) => !finding.warning)?.file ?? 'workflow.ts'
}

/** One workflow folder: its bar, and its canvas or what stops it from being drawn. */
export function LocalWorkflowView({ path, connected, changed, onBack }: LocalWorkflowViewProps) {
  const { data } = useQuery({
    queryKey: localCanvasKeys.workflow(path),
    queryFn: () => readLocalWorkflow(path),
    placeholderData: keepPreviousData,
  })
  // The last files that made a workflow stay on screen while newer ones don't.
  const [drawn, setDrawn] = useState<LocalCanvasState | null>(null)
  if (data?.document && data !== drawn) setDrawn(data)
  const full = useSyncExternalStore(onFullScreenChange, isFullScreen)
  const queries = useQueryClient()
  // Where moved nodes are until Save writes them. Kept here, above the canvas, so a redraw, a
  // file that can't be read or the CLI stopping loses none of them.
  const [held, setHeld] = useState<Record<string, Place>>({})
  // The names and inputs changed in a node's settings, until Save writes them to the node's file.
  const [edits, setEdits] = useState<NodeEdits>({})
  const [saving, setSaving] = useState(false)
  const [savedAt, setSavedAt] = useState<Date | null>(null)
  const [saveError, setSaveError] = useState<string | null>(null)
  const [leaving, setLeaving] = useState(false)
  const [reloading, setReloading] = useState(false)
  const [reloads, setReloads] = useState(0)

  const broken = data ? data.document === null : false
  const file = data && broken ? brokenFile(data) : null
  const waiting = unsavedMoves(held, drawn?.document?.nodes.map((node) => node.id) ?? [])
  const waitingEdits = unsavedEdits(edits, drawn?.document?.nodes ?? [])
  const dirty = waiting.length > 0 || waitingEdits.length > 0
  // A node edited here whose file changed meanwhile: neither is written over the other.
  const clash = clashing(edits, drawn?.document?.nodes ?? [])[0]
  const clashFile = clash ? (drawn?.nodeFiles?.[clash.id] ?? clash.name) : null
  const shown = useMemo(
    () => (drawn?.document ? withEdits(drawn.document, edits) : null),
    [drawn, edits],
  )
  const canSave = dirty && connected && !broken && !saving && !clash

  /** Writes every moved node to the layout file and every edited node to its own. True when all were written. */
  async function save(): Promise<boolean> {
    if (!canSave) return false
    setSaving(true)
    const written: string[] = []
    for (const [id, to] of waiting) {
      if (await moveLocalNode({ path, id, x: to.x, y: to.y })) written.push(id)
    }
    const edited: string[] = []
    let changedOnDisk: string | null = null
    let unwritten: string | null = null
    for (const { node, edit } of waitingEdits) {
      const outcome = await editLocalNode({
        path,
        id: node.id,
        name: edit.name,
        inputs: inputsOf({ ...node, data: edit.data }),
        was: edit.base,
      })
      if (outcome === 'written') edited.push(node.id)
      else if (outcome === 'changed') changedOnDisk ??= node.name
      else unwritten ??= node.name
    }
    await queries.invalidateQueries({ queryKey: localCanvasKeys.workflow(path) })
    setHeld((now) => afterSave(now, waiting, written))
    setEdits((now) => afterEditSave(now, waitingEdits, edited))
    setSaving(false)
    const all = written.length === waiting.length && edited.length === waitingEdits.length
    setSaveError(
      all
        ? null
        : changedOnDisk
          ? `“${changedOnDisk}” changed in your files since you opened it`
          : written.length < waiting.length
            ? `Couldn’t save to ${LAYOUT_FILE}`
            : `Couldn’t save “${unwritten}” to your files`,
    )
    if (all) setSavedAt(new Date())
    return all
  }

  // A settings field waits a moment before it hands over what was typed. Saving or leaving
  // right after typing takes it first, and reads the page as it is after that.
  const now = useRef({ save, dirty })
  now.current = { save, dirty }
  function typedIn() {
    flushSync(flushPendingEdits)
    return now.current
  }

  function handleAskReload() {
    setReloading(true)
  }

  /** Drops what the page holds and shows the files as they are. */
  function handleReload() {
    setReloading(false)
    setReloads((count) => count + 1)
    setEdits({})
    setHeld({})
    setSaveError(null)
  }

  function handleSave() {
    void typedIn().save()
  }

  function handleBack() {
    if (typedIn().dirty) setLeaving(true)
    else onBack?.()
  }

  function handleStay() {
    setLeaving(false)
  }

  function handleDiscardAndGo() {
    setLeaving(false)
    setEdits({})
    onBack?.()
  }

  async function handleSaveAndGo() {
    if (!(await save())) return
    setLeaving(false)
    onBack?.()
  }

  // Ctrl or ⌘ and S saves, as in an editor, also in full screen where the bar is hidden.
  // Closing the tab with moves not saved asks first.
  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      if (!(event.metaKey || event.ctrlKey) || event.key.toLowerCase() !== 's') return
      event.preventDefault()
      void typedIn().save()
    }
    function onLeave(event: BeforeUnloadEvent) {
      if (typedIn().dirty) event.preventDefault()
    }
    // The browser's back button asks too, with the page's own dialog.
    setLeaveGuard(() => {
      const unsaved = typedIn().dirty
      if (unsaved) setLeaving(true)
      return unsaved
    })
    window.addEventListener('keydown', onKey)
    window.addEventListener('beforeunload', onLeave)
    return () => {
      setLeaveGuard(null)
      window.removeEventListener('keydown', onKey)
      window.removeEventListener('beforeunload', onLeave)
    }
  })

  function handleFullScreen() {
    void document.documentElement.requestFullscreen()
  }

  function handleExitFullScreen() {
    void document.exitFullscreen()
  }

  if (!data) return null

  return (
    <div className="flex h-dvh flex-col bg-editor">
      {!full && (
        <LocalTopBar
          name={(drawn ?? data).name}
          kind={drawn?.document ? (drawn.document.kind ?? 'workflow') : undefined}
          path={path}
          onBack={onBack && handleBack}
          onFullScreen={handleFullScreen}
          save={{
            dirty,
            saving,
            savedAt,
            error: saveError,
            // Why Save is off while moves wait, or null when it can be pressed.
            blocked: !dirty ? null : !connected ? 'stopped' : file,
            changedFile: clashFile,
            onReload: handleAskReload,
            onSave: handleSave,
          }}
        />
      )}
      {drawn?.document && shown ? (
        <NodeRegistryProvider given={drawn.nodes}>
          <ReactFlowProvider>
            <LocalCanvasView
              path={path}
              document={shown}
              fileNodes={drawn.document.nodes}
              edits={edits}
              onEdits={setEdits}
              reloads={reloads}
              findings={data.findings}
              brokenFile={file}
              connected={connected}
              held={held}
              onHeld={setHeld}
              changed={changed}
              full={full}
              onExitFullScreen={handleExitFullScreen}
            />
          </ReactFlowProvider>
        </NodeRegistryProvider>
      ) : (
        <main className="flex flex-1 flex-col items-center justify-center gap-2 px-6 text-center">
          <h2 className="text-sm font-semibold text-foreground">
            Couldn’t read {brokenFile(data)}
          </h2>
          <p className="text-xs text-muted-foreground">Fix the file to see the canvas.</p>
          <ul className="mt-2 flex max-w-xl flex-col gap-1 text-left text-xs text-muted-foreground">
            {data.findings.map((finding, index) => (
              <li key={index}>
                {finding.file && <span className="font-mono">{finding.file}: </span>}
                {finding.message}
              </li>
            ))}
          </ul>
        </main>
      )}
      <ConfirmDialog
        open={reloading}
        onOpenChange={setReloading}
        title="Discard your unsaved canvas changes?"
        description="A node you edited here also changed in your files. Reloading replaces your unsaved changes with what is in your files."
        confirmLabel="Discard and reload"
        variant="warning"
        onConfirm={handleReload}
      />
      <UnsavedChangesDialog
        open={leaving}
        unsaved="The canvas has unsaved changes."
        switchTarget={null}
        canSave={canSave}
        saving={saving}
        onCancel={handleStay}
        onSaveAndGo={handleSaveAndGo}
        onDiscardAndGo={handleDiscardAndGo}
      />
    </div>
  )
}
