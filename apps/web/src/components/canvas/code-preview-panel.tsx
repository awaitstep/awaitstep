import type { KeyboardEvent } from 'react'
import { OWN_KEYS_ATTRIBUTE } from '../../lib/shortcuts/key-context'
import { useCanvasLayoutStore } from '../../stores/canvas-layout-store'
import { focusCanvasAction } from './canvas-tool-button'
import { CodePreview } from './code-preview'

/** The code this graph generates, in a card above its button at the canvas's bottom right. */
export function CodePreviewPanel() {
  const open = useCanvasLayoutStore((s) => s.openTool === 'code')
  const closeTool = useCanvasLayoutStore((s) => s.closeTool)
  if (!open) return null

  function handleClose() {
    closeTool('code')
    focusCanvasAction('view-code')
  }

  function handleKeyDown(event: KeyboardEvent) {
    event.stopPropagation()
    if (event.key === 'Escape' && !event.defaultPrevented) handleClose()
  }

  return (
    <aside
      data-panel="code-preview"
      aria-label="Generated code"
      tabIndex={-1}
      onKeyDown={handleKeyDown}
      {...{ [OWN_KEYS_ATTRIBUTE]: '' }}
      // As tall as leaves the tool bar above it in view, where there is room for that.
      className="h-[max(320px,calc(100%-200px))] max-h-full w-[min(640px,calc(100vw-2rem))] overflow-hidden rounded-xl border border-border bg-card shadow-lg outline-none"
    >
      <CodePreview onClose={handleClose} />
    </aside>
  )
}
