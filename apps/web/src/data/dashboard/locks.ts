import { useMutation, useQueryClient } from '@tanstack/react-query'
import { defineToast } from '../../lib/action-toast'
import { dashboardApi } from '../../lib/dashboard-api'
import type { LockTarget } from '../../types/dashboard/locks'
import { dashKeys, invalidateAll } from './keys'
import { usePlace } from './place'

/**
 * Turns the deletion lock on or off. The lock and the `delete` / `toggleLock`
 * capabilities it changes are read back through the shell's scope.
 */
export function useSetLock(target: LockTarget) {
  const client = useQueryClient()
  // The place the shell resolved: the id of what the page is on.
  const { level } = target
  const place = usePlace()
  const onProject =
    place?.org.org.slug === target.org && place.project?.project.slug === target.project
  const id =
    !place || !onProject
      ? undefined
      : level === 'project'
        ? place.project?.project.id
        : place.workspace?.workspace.slug === target.workspace
          ? place.workspace.workspace.id
          : undefined
  return useMutation({
    meta: {
      toast: defineToast<boolean>({
        success: (on) =>
          `${target.level === 'project' ? 'Project' : 'Workspace'} ${on ? 'locked' : 'unlocked'}`,
        error: (on) => `Couldn’t ${on ? 'lock' : 'unlock'} the ${target.level}`,
      }),
    },
    mutationFn: async (on: boolean): Promise<void> => {
      if (!id) throw new Error(`The ${level} has not loaded yet`)
      if (level === 'project') await dashboardApi.setProjectLock(target.org, id, on)
      else await dashboardApi.setWorkspaceLock(id, on)
    },
    onSuccess: () =>
      invalidateAll(client, [
        dashKeys.scope(),
        dashKeys.projects(target.org),
        dashKeys.inProject('workspaces', target.org, target.project),
      ]),
  })
}
