import { createAuthClient } from 'better-auth/react'
import { ApiError } from './api-client'
import {
  inferAdditionalFields,
  magicLinkClient,
  organizationClient,
  twoFactorClient,
} from 'better-auth/client/plugins'
import { passkeyClient } from '@better-auth/passkey/client'
import { actionToast, failureLine } from './action-toast'
import { signInPath } from './auth-redirect'
import { browserDraftStorage, clearAllDrafts, suspendDraftWrites } from './ide/draft-persistence'
import { useAuthStore } from '../stores/auth-store'
import { announceSignOut } from './auth-signal'
import { forgetRememberedInputs } from '../stores/remembered-inputs'

export const authClient = createAuthClient({
  baseURL: '',
  plugins: [
    magicLinkClient(),
    organizationClient(),
    // An authenticator app confirms sensitive changes; a passkey signs in and confirms.
    twoFactorClient(),
    passkeyClient(),
    // The API's own field on the person: when the first-run screens were done.
    inferAdditionalFields({
      user: {
        onboardedAt: { type: 'string', required: false, input: false },
        instanceOwner: { type: 'boolean', required: false, input: false },
      },
    }),
  ],
})

export const { signIn, signOut } = authClient

/**
 * Signs out, then shows sign-in with "Signed out"; `returnTo` (an app path) is
 * where signing in again goes. When the call fails you stay signed in, on the
 * page, with "Couldn't sign you out".
 */
export async function handleSignOut(returnTo?: string) {
  const res = await signOut().catch(() => null)
  if (!res || res.error) {
    const refusal = res?.error && new ApiError(res.error.message ?? '', res.error.status ?? 500)
    actionToast.error(failureLine(refusal, 'Couldn’t sign you out'))
    return
  }
  // Edits this browser kept for the code workspace must not outlive the session.
  suspendDraftWrites()
  await clearAllDrafts(browserDraftStorage).catch(() => undefined)
  // Trigger payloads and Quick test arguments can hold tokens.
  forgetRememberedInputs()
  announceSignOut()
  actionToast.successAfterReload('Signed out')
  useAuthStore.getState().clear()
  const { useOrgStore } = await import('../stores/org-store')
  useOrgStore.getState().clear()
  window.location.href = signInPath(returnTo)
}
