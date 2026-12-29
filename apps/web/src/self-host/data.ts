import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useRouter } from '@tanstack/react-router'
import type { DeployLogging } from '@awaitstep/ir'
import type {
  ApiAddInstanceOwner,
  ApiInstanceFeatures,
  ApiInstanceNotice,
  ApiInstanceOwnerMissing,
  ApiInstanceOwners,
  ApiInstancePlatform,
  ApiInstanceSettings,
  InstanceSettingsChange,
} from '@awaitstep/ir/self-host'
import { request } from '../lib/api-client'
import { apiPath } from '../lib/api-path'
import type { ChannelHome } from '../lib/channel-home'
import type { ModelHome } from '../lib/assistant/model-home'
import { INSTANCE_EXTENSION_ID } from './extension-id'

// Instance settings of a self-hosted install, on the extension's own API
// (`/api/ext/instance`). Each tab reads its own: General the access rules,
// Features the switches and the registry (both with the owner count the tabs
// show), Owners the list.

const base = `/ext/${INSTANCE_EXTENSION_ID}`

const keys = {
  settings: () => ['ext', INSTANCE_EXTENSION_ID, 'settings'] as const,
  features: () => ['ext', INSTANCE_EXTENSION_ID, 'features'] as const,
  owners: () => ['ext', INSTANCE_EXTENSION_ID, 'owners'] as const,
  platform: () => ['ext', INSTANCE_EXTENSION_ID, 'platform'] as const,
  channelNotice: () => ['ext', INSTANCE_EXTENSION_ID, 'channel-notice'] as const,
  ownerMissing: () => ['ext', INSTANCE_EXTENSION_ID, 'owner-missing'] as const,
}

export function useInstanceSettings() {
  return useQuery({
    queryKey: keys.settings(),
    queryFn: () => request<ApiInstanceSettings>(`${base}/settings`),
  })
}

export function useInstanceFeatures() {
  return useQuery({
    queryKey: keys.features(),
    queryFn: () => request<ApiInstanceFeatures>(`${base}/features`),
  })
}

/** The Platform settings tab: what the Workers this install deploys record by default. */
export function useInstancePlatform() {
  return useQuery({
    queryKey: keys.platform(),
    queryFn: () => request<ApiInstancePlatform>(`${base}/platform`),
  })
}

/** The dashboard notice's own read: whether `INSTANCE_OWNER_EMAIL` names no owner yet. */
export function useInstanceOwnerMissing() {
  return useQuery({
    queryKey: keys.ownerMissing(),
    queryFn: () => request<ApiInstanceOwnerMissing>(`${base}/owner-missing`),
  })
}

/** The instance's own channels, for the shared Notifications page. */
export const INSTANCE_CHANNELS: ChannelHome = {
  // A colon is in no organization's slug, which its own channels are kept under.
  key: `ext:${INSTANCE_EXTENSION_ID}`,
  name: 'This instance',
  reads: `${base}/page`,
  writes: base,
  query: '',
  followsDefaults: false,
}

/** The model for organizations without their own, in the shared Assistant settings. */
export const INSTANCE_MODEL: ModelHome = {
  key: `ext:${INSTANCE_EXTENSION_ID}`,
  path: `${base}/assistant`,
  query: '',
  privateAddress: true,
  everyone: true,
}

/** The dashboard home's hint to add a default channel; asked by instance owners alone. */
export function useChannelNotice({ enabled }: { enabled: boolean }) {
  return useQuery({
    queryKey: keys.channelNotice(),
    queryFn: () => request<ApiInstanceNotice>(`${base}/channel-notice`),
    enabled,
    // Adding a channel is the way out of it.
    staleTime: 0,
  })
}

export function useInstanceOwners() {
  return useQuery({
    queryKey: keys.owners(),
    queryFn: () => request<ApiInstanceOwners>(`${base}/owners`),
  })
}

/**
 * Save the General or Features tab, or finish first-run setup. The layout's own copy of
 * the rules (what is switched off, who may create organizations) is read
 * again, so the rest of the app follows at once.
 */
export function useUpdateInstanceSettings(
  toast: { success: string | null } = { success: 'Instance settings saved' },
) {
  const client = useQueryClient()
  const router = useRouter()
  return useMutation({
    meta: { toast: { success: toast.success, error: 'Couldn’t save the instance settings' } },
    mutationFn: (change: InstanceSettingsChange) =>
      request<{ ok: true }>(`${base}/settings`, { method: 'PATCH', body: JSON.stringify(change) }),
    onSuccess: async () => {
      await Promise.all([
        client.invalidateQueries({ queryKey: keys.settings() }),
        client.invalidateQueries({ queryKey: keys.features() }),
        router.invalidate(),
      ])
    },
  })
}

/** Save the Platform settings tab's Cloudflare logging switches. */
export function useUpdateInstancePlatform() {
  const client = useQueryClient()
  return useMutation({
    meta: {
      toast: { success: 'Platform settings saved', error: 'Couldn’t save the platform settings' },
    },
    mutationFn: (logging: DeployLogging) =>
      request<{ ok: true }>(`${base}/platform`, {
        method: 'PATCH',
        body: JSON.stringify({ cloudflare: { logging } }),
      }),
    onSuccess: async () => {
      await client.invalidateQueries({ queryKey: keys.platform() })
    },
  })
}

function useOwnersChanged() {
  const client = useQueryClient()
  return () =>
    Promise.all([
      client.invalidateQueries({ queryKey: keys.owners() }),
      client.invalidateQueries({ queryKey: keys.settings() }),
      client.invalidateQueries({ queryKey: keys.features() }),
    ])
}

export function useAddInstanceOwner() {
  const changed = useOwnersChanged()
  return useMutation({
    meta: { toast: { success: addedLine, error: 'Couldn’t add the owner' } },
    mutationFn: (email: string) =>
      request<ApiAddInstanceOwner>(`${base}/owners`, {
        method: 'POST',
        body: JSON.stringify({ email }),
      }),
    onSuccess: changed,
  })
}

function addedLine(_email: unknown, response: unknown): string {
  const data = response as ApiAddInstanceOwner
  if (!('invite' in data)) return 'Owner added'
  return data.emailed ? 'Invite emailed' : 'Invite saved. No email went out: ask them to sign in'
}

export function useRemoveOwnerInvite() {
  const changed = useOwnersChanged()
  return useMutation({
    meta: { toast: { success: 'Invite withdrawn', error: 'Couldn’t withdraw the invite' } },
    mutationFn: (email: string) =>
      request<{ ok: true }>(base + apiPath`/owner-invites/${email}`, { method: 'DELETE' }),
    onSuccess: changed,
  })
}

export function useRemoveInstanceOwner() {
  const changed = useOwnersChanged()
  return useMutation({
    meta: { toast: { success: 'Owner removed', error: 'Couldn’t remove the owner' } },
    mutationFn: (userId: string) =>
      request<{ ok: true }>(base + apiPath`/owners/${userId}`, { method: 'DELETE' }),
    onSuccess: changed,
  })
}
