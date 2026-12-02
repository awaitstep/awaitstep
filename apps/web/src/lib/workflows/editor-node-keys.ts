/** Every editor's node reads: what a publish or an install makes stale. */
export const EDITOR_NODES_KEY = 'editor-nodes'

export const editorNodeKeys = {
  placed: (workflowId: string, versionId?: string) =>
    [EDITOR_NODES_KEY, workflowId, 'placed', versionId ?? null] as const,
  offered: (workflowId: string) => [EDITOR_NODES_KEY, workflowId, 'offered'] as const,
  templates: (workflowId: string, types: readonly string[]) =>
    [EDITOR_NODES_KEY, workflowId, 'templates', types] as const,
}
