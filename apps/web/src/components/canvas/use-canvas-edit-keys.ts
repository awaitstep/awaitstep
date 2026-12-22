import { useEffect, useRef } from 'react'
import { useShallow } from 'zustand/react/shallow'
import {
  copyOnCanvas,
  createPasteGate,
  isCanvasEvent,
  pasteOnCanvas,
  type CanvasClipboard,
} from '../../lib/canvas/clipboard-events'
import { isTypingTarget } from '../../lib/typing-target'
import { useWorkflowStore } from '../../stores/workflow-store'
import { announceCopy, announceDuplicate, announcePaste } from './edit-feedback'
import { redoWithFeedback, undoWithFeedback } from './time-travel'

function getActiveSelection(): string[] {
  const { nodes, selectedNodeId } = useWorkflowStore.getState()
  const current = nodes.filter((n) => n.selected).map((n) => n.id)
  if (current.length > 0) return current
  return selectedNodeId ? [selectedNodeId] : []
}

/** Undo, redo, duplicate, copy and paste from the keyboard. */
export function useCanvasEditKeys() {
  const { readOnly, duplicateNodes, copyNodesText, pasteNodesFromText, pasteNodesFromClipboard } =
    useWorkflowStore(
      useShallow((s) => ({
        readOnly: s.readOnly,
        duplicateNodes: s.duplicateNodes,
        copyNodesText: s.copyNodesText,
        pasteNodesFromText: s.pasteNodesFromText,
        pasteNodesFromClipboard: s.pasteNodesFromClipboard,
      })),
    )
  // One paste per ⌘V: its paste event, or without one the clipboard API.
  const pasteGate = useRef(createPasteGate())

  useEffect(() => {
    function handleKeyDown(e: KeyboardEvent) {
      if (!(e.metaKey || e.ctrlKey) || e.altKey) return
      if (isTypingTarget(e.target)) return
      // Keys in a dialog above the canvas (⌘Z, ⌘V on one of its buttons) are not the canvas's.
      if ((e.target as HTMLElement | null)?.closest?.('[role="dialog"]')) return
      const key = e.key.toLowerCase()
      if (key === 'z') {
        e.preventDefault()
        // ⇧⌘Z redoes; ⌘Y is the Windows-style alias handled below.
        if (e.shiftKey) redoWithFeedback()
        else undoWithFeedback()
      } else if (key === 'y') {
        e.preventDefault()
        redoWithFeedback()
      } else if (key === 'd') {
        const ids = getActiveSelection()
        if (ids.length === 0) return
        e.preventDefault()
        if (readOnly) return
        announceDuplicate(duplicateNodes(ids))
      } else if (key === 'v' && !readOnly) {
        // ⌘C and ⌘V go through the browser's own copy and paste below, which
        // need no clipboard permission. A browser that fires no paste event
        // here (nothing editable focused) pastes through the clipboard API.
        // Pasted beside the copied nodes; the menu's Paste lands where it was opened.
        pasteGate.current.keyPressed()
        setTimeout(() => {
          if (!pasteGate.current.takeFallback()) return
          void pasteNodesFromClipboard().then(announcePaste)
        }, 0)
      }
    }

    let copied = 0
    const canvas: CanvasClipboard = {
      copySelection: () => {
        const ids = getActiveSelection()
        copied = ids.length
        return copyNodesText(ids)
      },
      paste: (text) => pasteNodesFromText(text),
      readOnly,
    }

    function handleCopy(e: ClipboardEvent) {
      if (!copyOnCanvas(e, canvas, window.getSelection()?.toString() ?? '')) return
      announceCopy(copied)
    }

    function handlePaste(e: ClipboardEvent) {
      if (!pasteGate.current.takeEvent()) {
        // The ⌘V already pasted through the clipboard API: keep the browser's own paste out too.
        if (isCanvasEvent(e)) e.preventDefault()
        return
      }
      announcePaste(pasteOnCanvas(e, canvas))
    }

    window.addEventListener('keydown', handleKeyDown)
    window.addEventListener('copy', handleCopy)
    window.addEventListener('paste', handlePaste)
    return () => {
      window.removeEventListener('keydown', handleKeyDown)
      window.removeEventListener('copy', handleCopy)
      window.removeEventListener('paste', handlePaste)
    }
  }, [duplicateNodes, copyNodesText, pasteNodesFromText, pasteNodesFromClipboard, readOnly])
}
