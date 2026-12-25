import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useRouter } from '@tanstack/react-router'
import type { AccountPasskey } from '@awaitstep/ir'
import {
  passkeyName,
  passkeyProblem,
  isBrowserFailure,
} from '../../components/second-step/second-step-format'
import { ApiError } from '../../lib/api-client'
import { authClient } from '../../lib/auth-client'
import { withConfirm } from '../../lib/confirm-gate'
import { dashboardApi } from '../../lib/dashboard-api'
import { afterAccountSteps, type WelcomeNeeds } from '../../components/onboarding/onboarding-steps'
import { routerTarget } from '../../components/navigation/router-shell-link'
import { authError } from './errors'
import { myInvitesQuery } from './invites'
import { dashKeys, invalidateAll } from './keys'

// The authenticator app and passkeys: better-auth's client holds the
// ceremonies; a code is only ever checked by `POST /account/confirm`.

// Turning the app on or off swaps the session, so the Sessions list changes with the account.
const SECOND_STEP_READS = [dashKeys.secondStep(), dashKeys.sessions()]

/** What a new authenticator app needs: the link the QR code draws, and the codes to keep. */
export interface AuthenticatorSetup {
  totpURI: string
  recoveryCodes: string[]
}

/** The authenticator app and passkeys on the account, from `GET /account/page/second-step`. */
export function useSecondStep() {
  return useQuery({
    queryKey: dashKeys.secondStep(),
    queryFn: () => dashboardApi.getSecondStep(),
  })
}

/** Starts an authenticator app: nothing is on until a code from it is confirmed. */
export function useStartAuthenticator() {
  return useMutation({
    meta: { toast: { success: null, error: 'Couldn’t set up the authenticator app' } },
    mutationFn: async (): Promise<AuthenticatorSetup> => {
      const res = await withConfirm(() => authClient.twoFactor.enable({}))
      if (res.error?.code === 'TOTP_ALREADY_ENABLED') {
        throw new ApiError('Your authenticator app is already on. Manage it in Account.', 400)
      }
      if (res.error || res.data.method !== 'totp') {
        throw authError(res.error, 'Couldn’t set up the authenticator app')
      }
      return { totpURI: res.data.totpURI, recoveryCodes: res.data.backupCodes }
    },
  })
}

/** The first code from a new app turns it on. A wrong one goes under the field. */
export function useTurnOnAuthenticator() {
  const client = useQueryClient()
  return useMutation({
    // A wrong code is said under the field, not in a toast.
    meta: { toast: { success: 'Authenticator app turned on', error: () => null } },
    mutationFn: async (code: string) => {
      await dashboardApi.confirmWithCode(code)
    },
    onSuccess: () => invalidateAll(client, SECOND_STEP_READS),
  })
}

export function useTurnOffAuthenticator() {
  const client = useQueryClient()
  return useMutation({
    meta: {
      toast: {
        success: 'Authenticator app turned off',
        error: 'Couldn’t turn off the authenticator app',
      },
    },
    mutationFn: async () => {
      const res = await withConfirm(() => authClient.twoFactor.disable({}))
      if (res.error) throw authError(res.error, 'Couldn’t turn off the authenticator app')
    },
    onSuccess: () => invalidateAll(client, SECOND_STEP_READS),
  })
}

/**
 * Adds a passkey on this device. The browser's prompt closed without one is
 * not a failure: it answers null and nothing is saved.
 */
export function useAddPasskey() {
  const client = useQueryClient()
  return useMutation({
    meta: { toast: { success: null, error: 'Couldn’t add the passkey' } },
    mutationFn: async (): Promise<AccountPasskey | null> => {
      const name = passkeyName(navigator.userAgent)
      const res = await withConfirm(() => authClient.passkey.addPasskey({ name }))
      if (res.error) {
        const problem = passkeyProblem(res.error, 'This browser couldn’t add a passkey.')
        if (problem === null) return null
        if (isBrowserFailure(res.error)) throw new Error(problem)
        throw new ApiError(problem, res.error.status ?? 400)
      }
      // The API answers the id, name and date only.
      const added = res.data as { id: string; name?: string | null }
      return { id: added.id, name: added.name ?? name, createdAt: new Date().toISOString() }
    },
    onSuccess: () => invalidateAll(client, SECOND_STEP_READS),
  })
}

export function useRenamePasskey() {
  const client = useQueryClient()
  return useMutation({
    meta: { toast: { success: 'Passkey renamed', error: 'Couldn’t rename the passkey' } },
    mutationFn: async ({ id, name }: { id: string; name: string }) => {
      const res = await authClient.passkey.updatePasskey({ id, name })
      if (res.error) throw authError(res.error, 'Couldn’t rename the passkey', 'name')
    },
    onSuccess: () => invalidateAll(client, SECOND_STEP_READS),
  })
}

export function useRemovePasskey() {
  const client = useQueryClient()
  return useMutation({
    meta: { toast: { success: 'Passkey removed', error: 'Couldn’t remove the passkey' } },
    mutationFn: async (id: string) => {
      const res = await withConfirm(() => authClient.passkey.deletePasskey({ id }))
      if (res.error) throw authError(res.error, 'Couldn’t remove the passkey')
    },
    onSuccess: () => invalidateAll(client, SECOND_STEP_READS),
  })
}

/** Names leaving the Security step, for the screen that must stay up until the next page is ready. */
export const LEAVE_SECURITY_KEY = ['leave-security'] as const

/**
 * Leaving the Security step marks the account through the first-run screens,
 * then goes to the invitations waiting, or straight on when there are none:
 * the owner's instance setup if it is still to do, else where they were heading.
 * The step stays on screen, its button loading, until that page is ready.
 */
export function useLeaveSecurityStep(next: string | undefined, needs: WelcomeNeeds) {
  const router = useRouter()
  const client = useQueryClient()
  return useMutation({
    mutationKey: LEAVE_SECURITY_KEY,
    meta: { toast: { success: null, error: 'Couldn’t continue' } },
    mutationFn: async () => {
      await dashboardApi.completeOnboarding()
      // Read now, so nobody is shown an empty invitations step on the way out.
      const invites = await client.fetchQuery(myInvitesQuery()).catch(() => [])
      const onward = routerTarget(afterAccountSteps(next, needs))
      if (invites.length > 0) {
        await router.navigate({
          to: '/welcome',
          search: { step: 'invitations', next },
          replace: true,
        })
      } else if (onward.kind === 'router') {
        await router.navigate({
          to: onward.to,
          search: onward.search,
          hash: onward.hash,
          replace: true,
        })
      } else {
        await router.navigate({ to: '/dashboard', replace: true })
      }
      await router.invalidate()
    },
  })
}
