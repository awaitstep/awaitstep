import { useState, useSyncExternalStore } from 'react'
import { keepPreviousData, useQuery } from '@tanstack/react-query'
import { ReactFlowProvider } from '@xyflow/react'
import type { LocalCanvasState } from '@awaitstep/ir'
import { NodeRegistryProvider } from '../../contexts/node-registry-context'
import { localCanvasKeys, readLocalWorkflow } from '../../lib/local-canvas/api'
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
const isFullScreen = () => document.fullscreenElement !== null

/** The file a broken folder should be fixed in: the first one its problems name. */
function brokenFile(state: LocalCanvasState): string {
  return state.findings.find((finding) => !finding.warning)?.file ?? 'workflow.json'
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

  function handleFullScreen() {
    void document.documentElement.requestFullscreen()
  }

  function handleExitFullScreen() {
    void document.exitFullscreen()
  }

  if (!data) return null
  const broken = data.document === null

  return (
    <div className="flex h-dvh flex-col bg-editor">
      {!full && (
        <LocalTopBar
          name={(drawn ?? data).name}
          path={path}
          onBack={onBack}
          onFullScreen={handleFullScreen}
        />
      )}
      {drawn?.document ? (
        <NodeRegistryProvider given={drawn.nodes}>
          <ReactFlowProvider>
            <LocalCanvasView
              path={path}
              document={drawn.document}
              findings={data.findings}
              brokenFile={broken ? brokenFile(data) : null}
              connected={connected}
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
    </div>
  )
}
