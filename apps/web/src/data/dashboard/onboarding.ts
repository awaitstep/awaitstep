import { useMutation } from '@tanstack/react-query'
import { useRouter } from '@tanstack/react-router'
import { authClient } from '../../lib/auth-client'
import { authError } from './errors'

/**
 * Leaving the name screen: saves a changed name, opens the Security step,
 * then reloads the signed-in layout's session. The page shows that step once
 * the session has the name; until then the name screen stays, still busy.
 * The account is marked through the screens on leaving Security.
 */
export function useFinishYouStep(next: string | undefined) {
  const router = useRouter()
  return useMutation({
    // Continue says nothing when it works: the next screen is the answer.
    meta: { toast: { success: null, error: 'Couldn’t continue' } },
    mutationFn: async ({ name }: { name?: string }) => {
      if (name !== undefined) {
        const res = await authClient.updateUser({ name })
        if (res.error) {
          // A refusal of the name belongs under the name; a server failure isn't about it.
          const field = (res.error.status ?? 400) < 500 ? 'name' : undefined
          throw authError(res.error, 'Could not save your name', field)
        }
      }
      await router.navigate({
        to: '/welcome',
        search: { step: 'security', next },
        replace: true,
      })
      await router.invalidate()
    },
  })
}
