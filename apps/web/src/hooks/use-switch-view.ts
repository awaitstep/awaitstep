import { useCallback } from 'react'
import { useNavigate } from '@tanstack/react-router'
import { useItemSlugs } from '../contexts/editor-scope-context'
import { actionToast } from '../lib/action-toast'
import { TESTING_REASON } from '../lib/assistant/lay-proposal'
import { useHeldViewStore } from '../stores/held-view-store'
import { editorSearch, type EditorSearch, type WorkspaceSurface } from '../lib/workflows/surfaces'

/**
 * Moves within the editor — Canvas ↔ Code, or to another version of the
 * same view — without adding a history entry, so Back leaves the editor
 * instead of replaying every toggle. It stays on the workflow's workspace URL.
 *
 * It is still a router navigation, so the URL stays in sync with the view
 * and the active view's unsaved-changes blocker still gets its say. While
 * Steppy tests the workflow the other view waits, whatever leads there.
 */
export function useSwitchView(workflowId: string) {
  const navigate = useNavigate()
  const scope = useItemSlugs()
  return useCallback(
    async (view: WorkspaceSurface, extra?: Omit<EditorSearch, 'view'>) => {
      const { held } = useHeldViewStore.getState()
      if (held?.workflowId === workflowId && held.view !== view) {
        actionToast.info(`${TESTING_REASON}. You can switch views when it’s done.`)
        return
      }
      await navigate({
        to: '/$org/$project/$workspace/workflows/$id',
        params: { ...scope, id: workflowId },
        // The workflow's chat stays open in the other view.
        search: (prev) =>
          editorSearch(view, { chat: (prev as Partial<EditorSearch>).chat, ...extra }),
        replace: true,
      })
    },
    [navigate, scope, workflowId],
  )
}
