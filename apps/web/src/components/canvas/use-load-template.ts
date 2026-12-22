import { fallbackPosition } from '../../lib/hydrate-workflow'
import type { WorkflowTemplate } from '../../lib/workflow-templates'
import { useWorkflowStore, type FlowNode } from '../../stores/workflow-store'

/** Puts a template's steps on the canvas. */
export function useLoadTemplate() {
  const loadWorkflow = useWorkflowStore((s) => s.loadWorkflow)

  return function loadTemplate(template: WorkflowTemplate) {
    const flowNodes: FlowNode[] = template.ir.nodes.map((irNode, i) => ({
      id: irNode.id,
      type: irNode.type,
      position: irNode.position ?? fallbackPosition(i),
      data: { irNode },
    }))

    const flowEdges = template.ir.edges.map((edge) => ({
      id: edge.id,
      source: edge.source,
      target: edge.target,
      label: edge.label,
    }))

    // A workflow that already exists was named when it was created: the
    // template brings its steps, not its name. An unsaved `/new` one takes both.
    const { workflowId, metadata } = useWorkflowStore.getState()
    const named = !!workflowId && workflowId !== 'new'
    loadWorkflow(
      {
        ...template.ir.metadata,
        ...(named && { name: metadata.name, description: metadata.description }),
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      },
      flowNodes,
      flowEdges,
    )
  }
}
