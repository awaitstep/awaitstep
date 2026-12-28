import { useMutation } from '@tanstack/react-query'
import { slugify } from '@awaitstep/ir'
import { useRouter } from '@tanstack/react-router'
import { rememberOrg } from '../../components/navigation/scope-memory'
import {
  afterAccountSteps,
  afterWelcome,
  safeNext,
  steppyPath,
  type WelcomeNeeds,
} from '../../components/onboarding/onboarding-steps'
import { ApiError } from '../../lib/api-client'
import { keepFirstProject, type FirstProject } from '../../components/onboarding/first-project'
import { leaveFirstRun } from '../../components/onboarding/leave-first-run'
import { authClient } from '../../lib/auth-client'
import { dashboardApi } from '../../lib/dashboard-api'
import { orgPath, projectWorkspacesPath } from '../../lib/dashboard-paths'
import { useFeatureOn } from '../../lib/feature-switches'
import { authError } from './errors'

// Continue says nothing when it works: the next screen is the answer.
const QUIET = { toast: { success: null, error: 'Couldn’t continue' } } as const

/**
 * Ends the first run of someone nobody invited: their name, their
 * organization and its first project, made in one request. On to where they
 * were heading, else to Steppy and into the project.
 */
export function useStartOrganization(next: string | undefined, needs: WelcomeNeeds) {
  const router = useRouter()
  const meetsSteppy = useFeatureOn('assistant')
  return useMutation({
    meta: QUIET,
    mutationFn: async (names: { name: string; organizationName: string }) => {
      const { place } = await dashboardApi.startOrganization(names)
      let path = afterWelcome(next)
      if (place) {
        rememberOrg(place.organization)
        const { organization: org, project, projectId } = place
        path = safeNext(next) ?? (project ? projectWorkspacesPath({ org, project }) : orgPath(org))
        if (!safeNext(next) && project && projectId && meetsSteppy) {
          keepFirstProject({ id: projectId, org, project })
          path = steppyPath({ org, project })
        }
      }
      leaveFirstRun(afterAccountSteps(path, needs))
    },
    // The install's rules changed while the form was open: read them again, which shows the screen they ask for.
    onError: (error) => {
      if (error instanceof ApiError && error.status === 403) void router.invalidate()
    },
  })
}

/** Gives the project just started the name the person typed; resolves to its address. */
export function useNameFirstProject({ id, org, project }: FirstProject) {
  return useMutation({
    // The reason shows under the field.
    meta: { toast: { success: null, error: () => null } },
    mutationFn: async (name: string): Promise<string> => {
      // Its own address isn't free to anyone, itself included.
      const same = slugify(name, 'project') === project
      const slug = same ? project : (await dashboardApi.getProjectSlug(org, name)).slug
      return (await dashboardApi.updateProject(org, id, { name, slug })).slug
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
