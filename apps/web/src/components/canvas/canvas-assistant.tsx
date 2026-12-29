import type { ComponentProps } from 'react'
import { useReactFlow } from '@xyflow/react'
import type { AssistantProposedChange } from '@awaitstep/ir'
import { useSwitchView } from '../../hooks/use-switch-view'
import { useWorkflowStore } from '../../stores/workflow-store'
import { EditorAssistant } from '../assistant/editor-assistant'

/** Steppy on the canvas: a change it names is shown there, or in Code when it is a file. */
export function CanvasAssistant(props: Omit<ComponentProps<typeof EditorAssistant>, 'onShow'>) {
  const { fitView } = useReactFlow()
  const switchView = useSwitchView(props.workflowId)
  const selectNode = useWorkflowStore((s) => s.selectNode)

  function handleShow({ kind, ref }: AssistantProposedChange) {
    if (kind === 'file') {
      void switchView('ide', { file: ref })
      return
    }
    selectNode(ref)
    void fitView({ nodes: [{ id: ref }], maxZoom: 1, padding: 0.6, duration: 300 })
  }

  return <EditorAssistant {...props} onShow={handleShow} />
}
