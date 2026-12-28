import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useItemSlugs } from '../../contexts/editor-scope-context'
import { type WorkflowSummary } from '../../lib/api-client'
import { workspacePath } from '../../lib/dashboard-paths'
import { downloadJsonFile } from '../../lib/download-file'
import { workflowLinks } from '../../lib/workflows/detail-links'
import { asWritten, exportedDocument } from '../../lib/workflows/import-file'
import { useGoTo } from '../navigation/router-shell-link'
import { useApi } from '../../contexts/api-client-context'

function irFileName(name: string) {
  return `${name.replace(/\s+/g, '-').toLowerCase()}.ir.json`
}

function kindWord(workflow: Pick<WorkflowSummary, 'kind'>): string {
  return workflow.kind === 'script' ? 'function' : 'workflow'
}

function capitalised(word: string): string {
  return word.charAt(0).toUpperCase() + word.slice(1)
}

/** What the actions need of the item. */
export type WorkflowActionsItem = Pick<
  WorkflowSummary,
  'id' | 'name' | 'description' | 'kind' | 'currentVersionId' | 'workspaceId'
>

/**
 * Duplicate, Export IR, Take down and Delete for one workflow, shared by its
 * page's ⋯ menu. Navigation stays in its workspace.
 */
export function useWorkflowActions(workflow: WorkflowActionsItem) {
  const api = useApi()
  const goTo = useGoTo()
  const scope = useItemSlugs()
  const queryClient = useQueryClient()
  const word = kindWord(workflow)
  const Word = capitalised(word)

  function invalidateLists() {
    void queryClient.invalidateQueries({ queryKey: ['workflows'] })
    void queryClient.invalidateQueries({ queryKey: ['all-deployments'] })
    // The dashboard's lists and the item's own page live under 'dash'.
    void queryClient.invalidateQueries({ queryKey: ['dash'] })
  }

  const remove = useMutation({
    meta: { toast: { success: `${Word} deleted`, error: `Couldn’t delete the ${word}` } },
    mutationFn: () => api.deleteWorkflow(workflow.id),
    onSuccess: () => {
      invalidateLists()
      // Back to the list it was in, replacing the gone page so Back can't reopen it.
      goTo(workspacePath(scope, workflow.kind === 'script' ? 'functions' : 'workflows'), {
        replace: true,
      })
    },
  })

  const takedown = useMutation({
    meta: { toast: { success: `${Word} taken down`, error: `Couldn’t take the ${word} down` } },
    /** The account to take it down from: one it is live on. `forget` when that account can't be reached. */
    mutationFn: async ({ connectionId, forget }: { connectionId: string; forget?: boolean }) => {
      const result = await api.takedownDeployment(workflow.id, connectionId, forget)
      if (!result.success) throw new Error(result.error ?? `Couldn’t take the ${word} down`)
      return result
    },
    onSuccess: () => {
      invalidateLists()
      void queryClient.invalidateQueries({ queryKey: ['workflow-full', workflow.id] })
    },
  })

  const duplicate = useMutation({
    meta: { toast: { success: `${Word} duplicated`, error: `Couldn’t duplicate the ${word}` } },
    mutationFn: async () => {
      // Read before anything is created: a version that can't be read makes no copy.
      const ir = workflow.currentVersionId
        ? asWritten(
            JSON.parse((await api.getVersion(workflow.id, workflow.currentVersionId)).ir) as object,
          )
        : undefined
      const copy = await api.createWorkflow({
        name: `${workflow.name} (copy)`,
        // None is null from the API, which the create refuses.
        description: workflow.description ?? undefined,
        kind: workflow.kind,
        // The copy stays beside the original, not in the project's first workspace.
        workspaceId: workflow.workspaceId,
      })
      if (ir !== undefined) {
        try {
          await api.createVersion(copy.id, { ir })
        } catch (error) {
          // A copy the save refused (over the node limit, or stored before one
          // of the save's rules) is not left behind empty.
          await api.deleteWorkflow(copy.id).catch(() => undefined)
          throw error
        }
      }
      return copy
    },
    onSuccess: (copy) => {
      invalidateLists()
      goTo(workflowLinks(scope, copy.id).overview)
    },
  })

  const exportIr = useMutation({
    meta: { toast: { success: `${Word} exported`, error: `Couldn’t export the ${word}` } },
    mutationFn: async () => {
      if (!workflow.currentVersionId) throw new Error('No version to export')
      const ver = await api.getVersion(workflow.id, workflow.currentVersionId)
      return ver.ir
    },
    onSuccess: (irJson) =>
      downloadJsonFile(
        irFileName(workflow.name),
        exportedDocument(irJson, workflow.kind ?? 'workflow'),
      ),
  })

  return { remove, takedown, duplicate, exportIr }
}
