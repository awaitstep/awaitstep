import { useCallback, useMemo, useState, type RefObject } from 'react'
import type { ReactFlowInstance } from '@xyflow/react'
import { useShallow } from 'zustand/react/shallow'
import { stepSourcePath } from '@awaitstep/ir'
import { useSwitchView } from '../../hooks/use-switch-view'
import { focusNodeName, focusNodeSettings } from '../../lib/canvas/node-settings-anchor'
import { isTriggerNodeId } from '../../lib/trigger/trigger-view'
import { useCanvasLayoutStore } from '../../stores/canvas-layout-store'
import { useWorkflowStore, type FlowNode } from '../../stores/workflow-store'
import type { ContextMenuAction } from './canvas-context-menu'
import { FIT_VIEW_OPTIONS, VIEW_DURATION_MS } from './canvas-viewport'
import { announceCopy, announceDuplicate, announcePaste } from './edit-feedback'
import { canLeaveSelectedNode } from './leave-guard'

interface CanvasMenuInput {
  reactFlowInstance: RefObject<ReactFlowInstance<FlowNode> | null>
  workflowId: string | null
  versionParam?: string
}

/** The menu a right-click or a node's "Step actions" opens, and what each of its items does. */
export function useCanvasMenu({ reactFlowInstance, workflowId, versionParam }: CanvasMenuInput) {
  const {
    readOnly,
    duplicateNodes,
    copyNodesToClipboard,
    pasteNodesFromClipboard,
    removeNode,
    setTrigger,
    selectNode,
  } = useWorkflowStore(
    useShallow((s) => ({
      readOnly: s.readOnly,
      duplicateNodes: s.duplicateNodes,
      copyNodesToClipboard: s.copyNodesToClipboard,
      pasteNodesFromClipboard: s.pasteNodesFromClipboard,
      removeNode: s.removeNode,
      setTrigger: s.setTrigger,
      selectNode: s.selectNode,
    })),
  )
  const switchView = useSwitchView(workflowId ?? 'new')
  const [contextMenu, setContextMenu] = useState<
    | { type: 'node'; x: number; y: number; nodeId: string }
    | { type: 'pane'; x: number; y: number; flowPosition: { x: number; y: number } }
    | null
  >(null)

  // One function throughout: the menu listens on the document, and a new one
  // mid-keypress (Esc also re-renders the canvas) would miss that press.
  const closeContextMenu = useCallback(() => setContextMenu(null), [])

  const menuNodeId = contextMenu?.type === 'node' ? contextMenu.nodeId : null
  const menuNodeValue = useMemo(
    () => ({ nodeId: menuNodeId, close: closeContextMenu }),
    [menuNodeId, closeContextMenu],
  )

  const onNodeContextMenu = useCallback((event: React.MouseEvent, node: FlowNode) => {
    event.preventDefault()
    setContextMenu({ type: 'node', x: event.clientX, y: event.clientY, nodeId: node.id })
  }, [])

  const onPaneContextMenu = useCallback(
    (event: React.MouseEvent | MouseEvent) => {
      event.preventDefault()
      if (!reactFlowInstance.current) return
      const flowPosition = reactFlowInstance.current.screenToFlowPosition({
        x: event.clientX,
        y: event.clientY,
      })
      setContextMenu({ type: 'pane', x: event.clientX, y: event.clientY, flowPosition })
    },
    [reactFlowInstance],
  )

  const handleContextMenuAction = useCallback(
    (action: ContextMenuAction) => {
      if (!contextMenu) return
      if (contextMenu.type === 'node') {
        if (action === 'settings' || action === 'rename') {
          setContextMenu(null)
          if (!canLeaveSelectedNode(contextMenu.nodeId)) return
          selectNode(contextMenu.nodeId)
          const layout = useCanvasLayoutStore.getState()
          layout.closeToolPanels()
          layout.setInspectorOpen(true)
          if (action === 'rename') focusNodeName()
          else focusNodeSettings()
          return
        }
        if (action === 'open-code') {
          setContextMenu(null)
          void switchView('ide', {
            version: readOnly ? versionParam : undefined,
            file: stepSourcePath(contextMenu.nodeId),
          })
          return
        }
        const selected = useWorkflowStore
          .getState()
          .nodes.filter((n) => n.selected)
          .map((n) => n.id)
        if (isTriggerNodeId(contextMenu.nodeId)) {
          if (action === 'delete' && !readOnly) {
            setTrigger(null)
            selectNode(null)
          }
          setContextMenu(null)
          return
        }
        const ids = selected.includes(contextMenu.nodeId) ? selected : [contextMenu.nodeId]
        if (action === 'duplicate') {
          if (!readOnly) {
            announceDuplicate(duplicateNodes(ids))
          }
        } else if (action === 'copy') {
          void copyNodesToClipboard(ids).then((ok) => {
            if (ok) announceCopy(ids.length)
          })
        } else if (action === 'delete') {
          if (!readOnly) {
            ids.forEach((id) => removeNode(id))
          }
        }
      } else if (action === 'add') {
        useCanvasLayoutStore.getState().showTool('add-step', contextMenu.flowPosition)
      } else if (action === 'fit') {
        void reactFlowInstance.current?.fitView({ ...FIT_VIEW_OPTIONS, duration: VIEW_DURATION_MS })
      } else if (action === 'paste') {
        if (!readOnly) {
          void pasteNodesFromClipboard(contextMenu.flowPosition).then(announcePaste)
        }
      }
      setContextMenu(null)
    },
    [
      reactFlowInstance,
      contextMenu,
      duplicateNodes,
      copyNodesToClipboard,
      pasteNodesFromClipboard,
      removeNode,
      readOnly,
      setTrigger,
      selectNode,
      switchView,
      versionParam,
    ],
  )

  return {
    contextMenu,
    menuNodeValue,
    closeContextMenu,
    onNodeContextMenu,
    onPaneContextMenu,
    handleContextMenuAction,
  }
}
