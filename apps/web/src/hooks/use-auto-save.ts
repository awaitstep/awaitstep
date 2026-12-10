import { useEffect, useRef } from 'react'
import { useWorkflowStore } from '../stores/workflow-store'
import type { AutoSaveOutcome } from './use-workflow-persistence'

interface UseAutoSaveOpts {
  enabled: boolean
  delayMs?: number
  save: () => Promise<AutoSaveOutcome>
}

type StoreState = ReturnType<typeof useWorkflowStore.getState>

/** What a save writes; selection and view state are left out. */
const WATCHED = [
  'isDirty',
  'nodes',
  'edges',
  'metadata',
  'workflowEnvVars',
  'dependencies',
  'triggerCode',
  'deployConfig',
] as const satisfies readonly (keyof StoreState)[]

function watchedChanged(next: StoreState, prev: StoreState): boolean {
  return WATCHED.some((key) => next[key] !== prev[key])
}

/**
 * Debounced auto-save: schedules `save()` `delayMs` after the last meaningful
 * change to the workflow store, and resets the timer on each subsequent change
 * while still dirty. The watched slice excludes selection state so simply
 * clicking a node does not push back the save.
 *
 * Cancels the timer when the workflow becomes clean (e.g. after a manual save)
 * or when `enabled` flips to false (read-only / new workflows).
 */
export function useAutoSave({ enabled, delayMs = 30_000, save }: UseAutoSaveOpts) {
  const saveRef = useRef(save)
  saveRef.current = save

  // A store subscription, not a render-time read: every drag frame is a change
  // here, and reading it in render re-rendered the whole editor on each one.
  useEffect(() => {
    if (!enabled) return
    let timer: ReturnType<typeof setTimeout> | undefined
    function schedule(state: StoreState) {
      clearTimeout(timer)
      timer = undefined
      if (!state.isDirty) return
      timer = setTimeout(() => {
        void saveRef.current()
      }, delayMs)
    }
    schedule(useWorkflowStore.getState())
    const unsubscribe = useWorkflowStore.subscribe((state, prev) => {
      if (watchedChanged(state, prev)) schedule(state)
    })
    return () => {
      unsubscribe()
      clearTimeout(timer)
    }
  }, [enabled, delayMs])
}
