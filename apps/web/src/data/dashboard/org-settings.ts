import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import type { ConnectionAccount } from '@awaitstep/ir'
import { defineToast, upstreamToast } from '../../lib/action-toast'
import { authError } from './errors'
import { authClient } from '../../lib/auth-client'
import { withConfirm } from '../../lib/confirm-gate'
import { dashboardApi } from '../../lib/dashboard-api'
import type { AccessGrant } from '../../types/dashboard/access'
import type {
  Connection,
  NewConnectionInput,
  NewInvitesInput,
  OrgUpdate,
  PersonAccess,
} from '../../types/dashboard/org-settings'
import type { ScopeOrg } from '../../types/dashboard/scope'
import { toPersonAccess } from './api/access'
import { pagedList } from './paged-list'
import {
  oauthStartBody,
  toConnection,
  toProjectsBody,
  type OAuthStartOptions,
} from './api/connections'
import { allPages } from './api/pages'
import { dashKeys, invalidateAll } from './keys'
import { useOrgPlace } from './place'
import { ITEM_PAGES_KEY } from '../../lib/workflows/item-page-cache'

/** The access editor's data for one person; waits for a person. */
/** `addToProject`: the project's slug the editor was opened to add them to. */
export function usePersonAccess(org: string, userId: string | null, addToProject?: string) {
  return useQuery({
    queryKey: dashKeys.personAccess(org, userId ?? '', addToProject),
    queryFn: (): Promise<PersonAccess> =>
      dashboardApi.getPersonAccess(org, userId!, addToProject).then(toPersonAccess),
    enabled: userId !== null,
  })
}

/** Everything someone's access shows up in, across the org. */
function accessKeys(org: string) {
  return [
    dashKeys.orgMembers(org),
    dashKeys.inOrg('members', org),
    dashKeys.inOrg('workspaces', org),
    dashKeys.inOrg('setup', org),
    dashKeys.projects(org),
    dashKeys.orgs(),
    dashKeys.scope(),
  ]
}

export function useSaveAccess(org: string) {
  const client = useQueryClient()
  return useMutation({
    meta: { toast: { success: 'Access saved', error: 'Couldn’t save the access' } },
    mutationFn: async ({ userId, grant }: { userId: string; grant: AccessGrant }) => {
      await dashboardApi.saveAccess(org, userId, grant)
    },
    onSuccess: () => invalidateAll(client, accessKeys(org)),
  })
}

export function useRemoveFromOrg(org: string) {
  const client = useQueryClient()
  return useMutation({
    meta: {
      toast: {
        success: 'Removed from the organization',
        error: 'Couldn’t remove them from the organization',
      },
    },
    mutationFn: async (userId: string) => {
      await dashboardApi.removeFromOrg(org, userId)
    },
    onSuccess: () => invalidateAll(client, accessKeys(org)),
  })
}

/** Invite people: one invitation per address, each emailed. The list refetches for the rows. */
export function useSendInvites(org: string) {
  const client = useQueryClient()
  return useMutation({
    meta: {
      toast: defineToast<NewInvitesInput>({
        success: (v) => (v.emails.length === 1 ? 'Invite sent' : `${v.emails.length} invites sent`),
        error: (v) =>
          v.emails.length === 1 ? 'Couldn’t send the invite' : 'Couldn’t send the invites',
      }),
    },
    mutationFn: async (input: NewInvitesInput): Promise<void> => {
      await dashboardApi.sendInvites(org, input)
    },
    onSuccess: () => invalidateAll(client, [dashKeys.invitations(org)]),
  })
}

export function useResendInvite(org: string) {
  const client = useQueryClient()
  return useMutation({
    meta: { toast: { success: 'Invite sent again', error: 'Couldn’t resend the invite' } },
    mutationFn: async (invitationId: string) => {
      await dashboardApi.resendInvite(org, invitationId)
    },
    onSuccess: () => invalidateAll(client, [dashKeys.invitations(org)]),
  })
}

export function useCancelInvite(org: string) {
  const client = useQueryClient()
  return useMutation({
    meta: { toast: { success: 'Invite canceled', error: 'Couldn’t cancel the invite' } },
    mutationFn: async (invitationId: string) => {
      await dashboardApi.cancelInvite(org, invitationId)
    },
    onSuccess: () => invalidateAll(client, [dashKeys.invitations(org)]),
  })
}

/** The org's Cloudflare accounts in full, for extensions; the dashboard reads `useOrgAccountCards`. */
export function useConnections(org: string) {
  return useQuery({
    queryKey: dashKeys.connections(org),
    queryFn: (): Promise<Connection[]> =>
      allPages((cursor) => dashboardApi.listConnections(org, cursor)).then((res) =>
        res.data.map(toConnection),
      ),
  })
}

/** Org → Connections: its cards, a page at a time. */
export function useOrgAccountCards(org: string) {
  return useInfiniteQuery(
    pagedList({
      queryKey: dashKeys.orgAccountCards(org),
      fetchPage: (cursor) => dashboardApi.listOrgAccountCards(org, cursor),
      toItem: toConnection,
    }),
  )
}

/**
 * The org's own Cloudflare accounts with only what an accounts page shows:
 * name, account suffix, how it signs in, whether it can deploy, token health.
 */
export function useOrgAccounts(org: string) {
  return useQuery({
    queryKey: dashKeys.connectionAccounts(org),
    queryFn: (): Promise<ConnectionAccount[]> =>
      allPages((cursor) => dashboardApi.listConnectionAccounts(org, cursor)).then(
        (res) => res.data,
      ),
  })
}

/** Whether this deployment offers the OAuth connect flow; the dummy source always does. */
export function useOAuthStatus(enabled = true) {
  return useQuery({
    queryKey: ['oauth-status'],
    // The dummy source can't run the real browser flow, so it offers the token path.
    queryFn: (): Promise<{ enabled: boolean }> => dashboardApi.getOAuthStatus(),
    enabled,
    staleTime: 60_000,
  })
}

/**
 * Starts connecting a Cloudflare account: the API records the pending
 * authorization, and the browser goes to Cloudflare. A refusal (no rights,
 * too many pending) is toasted with the server's reason and the page stays.
 *
 * `starting` holds from the request until the page is gone, and `start` does
 * nothing meanwhile: each start is a pending authorization counted against
 * the person's cap, so a double click must not make two. Coming back with
 * the browser's Back button restores the page as it was, so it lets go then.
 */
export function useStartCloudflareOAuth() {
  const mutation = useMutation({
    meta: { toast: { success: null, error: 'Couldn’t start connecting the account' } },
    mutationFn: async (input: { org: string; options?: OAuthStartOptions }) => {
      const answer = await dashboardApi.startCloudflareOAuth(
        oauthStartBody(input.org, input.options),
      )
      // Only a web address: never a `javascript:` URL from a misconfigured API.
      if (!/^https?:$/.test(new URL(answer.url, window.location.href).protocol)) {
        throw new Error('The sign-in address isn’t a web address')
      }
      return answer
    },
    onSuccess: ({ url }) => {
      window.addEventListener('pageshow', () => mutation.reset(), { once: true })
      window.location.assign(url)
    },
  })
  const starting = mutation.isPending || mutation.isSuccess

  function start(input: { org: string; options?: OAuthStartOptions }) {
    if (!starting) mutation.mutate(input)
  }

  return { start, starting }
}

/**
 * Connections change the cards, each project's accounts (under this key),
 * the "Cloudflare connected" setup step, items' own pages, and the old pages' list (`queries.connections`, behind the deploy page and the
 * canvas dialogs) — always mounted, so a change here reaches it without a reload.
 */
function connectionKeys(org: string) {
  return [
    dashKeys.connections(org),
    dashKeys.inOrg('setup', org),
    LEGACY_CONNECTIONS,
    ITEM_PAGES_KEY,
  ]
}

/** `queries.connections.list`'s key prefix: every org's, as the old pages key by org id. */
const LEGACY_CONNECTIONS = ['connections']

/** Connect Cloudflare: on the API the token is checked with Cloudflare before anything is stored. */
export function useConnect(org: string) {
  const client = useQueryClient()
  return useMutation({
    meta: {
      toast: { success: 'Connection added', error: upstreamToast('Couldn’t add the connection') },
    },
    mutationFn: async (input: NewConnectionInput) => {
      await dashboardApi.createConnection(org, {
        name: input.name.trim(),
        accountId: input.accountId.trim(),
        apiToken: input.token.trim(),
        ...toProjectsBody(input.projects),
      })
    },
    onSuccess: () => invalidateAll(client, connectionKeys(org)),
  })
}

export function useReplaceToken(org: string) {
  const client = useQueryClient()
  return useMutation({
    meta: {
      toast: { success: 'Token replaced', error: upstreamToast('Couldn’t replace the token') },
    },
    mutationFn: async ({
      connectionId,
      token,
      accountId,
    }: {
      connectionId: string
      token: string
      accountId?: string
    }) => {
      await dashboardApi.updateConnection(org, connectionId, {
        apiToken: token.trim(),
        ...(accountId && { accountId: accountId.trim() }),
      })
    },
    onSuccess: () => invalidateAll(client, connectionKeys(org)),
  })
}

export function useUpdateConnection(org: string) {
  const client = useQueryClient()
  return useMutation({
    meta: { toast: { success: 'Connection saved', error: 'Couldn’t save the connection' } },
    mutationFn: async ({
      connectionId,
      update,
    }: {
      connectionId: string
      update: { name?: string; projects?: 'all' | string[] }
    }) => {
      await dashboardApi.updateConnection(org, connectionId, {
        ...(update.name !== undefined && { name: update.name.trim() }),
        ...(update.projects !== undefined && toProjectsBody(update.projects)),
      })
    },
    onSuccess: () => invalidateAll(client, connectionKeys(org)),
  })
}

export function useRemoveConnection(org: string) {
  const client = useQueryClient()
  return useMutation({
    meta: { toast: { success: 'Connection removed', error: 'Couldn’t remove the connection' } },
    /** A connection id, or `{ connectionId, leaveRunning }` to delete it with workflows still deployed. */
    mutationFn: async (target: string | { connectionId: string; leaveRunning?: boolean }) => {
      const { connectionId, leaveRunning = false } =
        typeof target === 'string' ? { connectionId: target } : target
      await dashboardApi.deleteConnection(org, connectionId, leaveRunning)
    },
    onSuccess: () => invalidateAll(client, connectionKeys(org)),
  })
}

/** A refusal from better-auth; the slug hook's name the URL, so they go under the URL field. */
function orgAuthError(error: { message?: string; status?: number } | null, fallback: string) {
  return authError(error, fallback, /slug|url/i.test(error?.message ?? '') ? 'slug' : undefined)
}

/**
 * Org Settings → General. On the API the name and URL are better-auth's:
 * its own update call, whose hook refuses a reserved or taken URL. The
 * logo is uploaded first, to its own route. A new URL leaves every query
 * through the old slug stale rather than refetched (the page follows the
 * new URL).
 */
export function useUpdateOrg(org: string) {
  const client = useQueryClient()
  const current = useOrgPlace(org)?.org ?? null
  return useMutation({
    meta: { toast: { success: 'Organization saved', error: 'Couldn’t save the organization' } },
    mutationFn: async ({
      logo,
      ...update
    }: OrgUpdate): Promise<Pick<ScopeOrg, 'slug' | 'logo'>> => {
      if (!current) throw new Error('The organization has not loaded yet')
      let savedLogo = current.logo
      if (logo) savedLogo = (await dashboardApi.uploadOrgLogo(current.id, logo)).logo
      else if (logo === null) savedLogo = (await dashboardApi.removeOrgLogo(current.id)).logo
      const name = update.name?.trim()
      const data = {
        ...(name && name !== current.name && { name }),
        ...(update.slug !== undefined && { slug: update.slug }),
      }
      if (Object.keys(data).length > 0) {
        const res = await authClient.organization.update({ organizationId: current.id, data })
        if (res.error) throw orgAuthError(res.error, 'Couldn’t save the organization')
      }
      return { slug: update.slug ?? current.slug, logo: savedLogo }
    },
    // Settled, not succeeded: a logo saved (and the old one deleted) before
    // a refused URL must not leave its old path in the caches.
    onSettled: (updated) =>
      invalidateAll(client, [['dash']], !updated || updated.slug === org ? undefined : { org }),
  })
}

/** Deletes an org with no projects left (owners only); better-auth's hook refuses otherwise. */
export function useDeleteOrg(org: string) {
  const client = useQueryClient()
  const current = useOrgPlace(org)?.org ?? null
  return useMutation({
    meta: { toast: { success: 'Organization deleted', error: 'Couldn’t delete the organization' } },
    mutationFn: async (): Promise<void> => {
      if (!current) throw new Error('The organization has not loaded yet')
      const organizationId = current.id
      const res = await withConfirm(() => authClient.organization.delete({ organizationId }))
      if (res.error) throw orgAuthError(res.error, 'Couldn’t delete the organization')
    },
    onSuccess: () => invalidateAll(client, [['dash']], { org }),
  })
}
