import { useMutation } from '@tanstack/react-query'
import { useRouter } from '@tanstack/react-router'
import { rememberOrg } from '../../components/navigation/scope-memory'
import {
  afterAccountSteps,
  afterWelcome,
  safeNext,
  type WelcomeNeeds,
} from '../../components/onboarding/onboarding-steps'
import { ApiError } from '../../lib/api-client'
import { leaveFirstRun } from '../../components/onboarding/leave-first-run'
import { authClient } from '../../lib/auth-client'
import { dashboardApi } from '../../lib/dashboard-api'
import { orgPath, projectWorkspacesPath } from '../../lib/dashboard-paths'
import { authError } from './errors'

// Continue says nothing when it works: the next screen is the answer.
const QUIET = { toast: { success: null, error: 'Couldn’t continue' } } as const

/**
 * Ends the first run of someone nobody invited: their name, their
 * organization and its first project, made in one request. On to where they
 * were heading, else into the project.
 */
export function useStartOrganization(next: string | undefined, needs: WelcomeNeeds) {
  const router = useRouter()
  return useMutation({
    meta: QUIET,
    mutationFn: async (names: { name: string; organizationName: string }) => {
      const { place } = await dashboardApi.startOrganization(names)
      let path = afterWelcome(next)
      if (place) {
        rememberOrg(place.organization)
        const { organization: org, project } = place
        path = safeNext(next) ?? (project ? projectWorkspacesPath({ org, project }) : orgPath(org))
      }
      leaveFirstRun(afterAccountSteps(path, needs))
    },
    // The install's rules changed while the form was open: read them again, which shows the screen they ask for.
    onError: (error) => {
      if (error instanceof ApiError && error.status === 403) void router.invalidate()
    },
  })
}

/** Ends the first run of everyone else: saves a name they typed and goes on to `path`. */
export function useFinishFirstRun(needs: WelcomeNeeds) {
  return useMutation({
    meta: QUIET,
    mutationFn: async ({ name, path }: { name?: string; path: string }) => {
      if (name !== undefined) {
        const res = await authClient.updateUser({ name })
        if (res.error) {
          // A refusal of the name belongs under the name; a server failure isn't about it.
          const field = (res.error.status ?? 400) < 500 ? 'name' : undefined
          throw authError(res.error, 'Couldn’t save your name', field)
        }
      }
      await dashboardApi.completeOnboarding()
      leaveFirstRun(afterAccountSteps(path, needs))
    },
  })
}
