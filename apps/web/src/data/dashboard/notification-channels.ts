import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import type { AlertKind, ChannelFields, ChannelKind } from '@awaitstep/ir'
import { dashboardApi } from '../../lib/dashboard-api'
import { dashKeys, invalidateAll } from './keys'

// Org Settings → Notifications: channels, and which of them each alert goes to.

export function useChannels(org: string, { enabled = true }: { enabled?: boolean } = {}) {
  return useQuery({
    queryKey: dashKeys.notificationChannels(org),
    queryFn: () => dashboardApi.listNotificationChannels(org).then((res) => res.data),
    enabled,
  })
}

/** The kinds that can be added here. */
export function useChannelKinds(org: string) {
  return useQuery({
    queryKey: dashKeys.notificationChannelOptions(org),
    queryFn: () => dashboardApi.getChannelOptions(org).then((res) => res.kinds),
  })
}

export function useChannel(org: string, id: string) {
  return useQuery({
    queryKey: dashKeys.notificationChannel(org, id, 'details'),
    queryFn: () => dashboardApi.getNotificationChannel(org, id),
    // Its form starts from what is saved now, not from an earlier visit.
    gcTime: 0,
  })
}

export function useChannelMessages(org: string, id: string) {
  return useQuery({
    queryKey: dashKeys.notificationChannel(org, id, 'messages'),
    queryFn: () => dashboardApi.listChannelMessages(org, id).then((res) => res.data),
  })
}

/** What deleting a channel changes. */
export function useChannelRemoval(org: string, id: string) {
  return useQuery({
    queryKey: dashKeys.notificationChannel(org, id, 'removal'),
    queryFn: () => dashboardApi.getChannelRemoval(org, id),
    gcTime: 0,
  })
}

export function useAlertRules(org: string) {
  return useQuery({
    queryKey: dashKeys.notificationRules(org),
    queryFn: () => dashboardApi.listAlertRules(org).then((res) => res.data),
  })
}

/** One alert's steps, and every channel it could use. */
export function useAlertRule(org: string, kind: AlertKind) {
  return useQuery({
    queryKey: dashKeys.notificationRule(org, kind),
    queryFn: () => dashboardApi.getAlertRule(org, kind),
    gcTime: 0,
  })
}

/** The list and the rules, which name channels; nothing waits for them. */
function useRefreshChannels(org: string) {
  const client = useQueryClient()
  return () =>
    void invalidateAll(client, [
      dashKeys.notificationChannels(org),
      dashKeys.notificationRules(org),
    ])
}

export function useCreateChannel(org: string) {
  return useMutation({
    meta: { toast: { success: 'Channel added', error: 'Couldn’t add the channel' } },
    mutationFn: (input: {
      kind: ChannelKind
      name: string
      fields: ChannelFields
      failures: boolean
    }) => dashboardApi.createNotificationChannel(org, input),
    onSuccess: useRefreshChannels(org),
  })
}

export function useUpdateChannel(org: string) {
  return useMutation({
    meta: { toast: { success: 'Channel saved', error: 'Couldn’t save the channel' } },
    mutationFn: ({
      id,
      ...change
    }: {
      id: string
      name?: string
      enabled?: boolean
      fields?: ChannelFields
      revision?: number
    }) => dashboardApi.updateNotificationChannel(org, id, change),
    onSuccess: useRefreshChannels(org),
  })
}

export function useDeleteChannel(org: string) {
  return useMutation({
    meta: { toast: { success: 'Channel deleted', error: 'Couldn’t delete the channel' } },
    mutationFn: (id: string) => dashboardApi.deleteNotificationChannel(org, id),
    onSuccess: useRefreshChannels(org),
  })
}

/** A test through a channel not saved yet. */
export function useTestNewChannel(org: string) {
  return useMutation({
    // How it went is said beside the button.
    meta: { toast: { success: null, error: 'Couldn’t send the test' } },
    mutationFn: (input: { kind: ChannelKind; fields: ChannelFields }) =>
      dashboardApi.testNewChannel(org, input),
  })
}

/** A test through a saved channel; `fields` typed over it are sent with, not saved. */
export function useTestChannel(org: string) {
  const client = useQueryClient()
  return useMutation({
    meta: { toast: { success: null, error: 'Couldn’t send the test' } },
    mutationFn: ({ id, fields }: { id: string; fields?: ChannelFields }) =>
      dashboardApi.testChannel(org, id, { fields }),
    onSuccess: () => void invalidateAll(client, [dashKeys.notificationChannels(org)]),
  })
}

export function useNewChannelSecret(org: string) {
  return useMutation({
    meta: { toast: { success: 'New secret made', error: 'Couldn’t make a new secret' } },
    mutationFn: (id: string) => dashboardApi.newChannelSecret(org, id),
  })
}

export function useSaveAlertRule(org: string, kind: AlertKind) {
  return useMutation({
    meta: { toast: { success: 'Alert saved', error: 'Couldn’t save the alert' } },
    mutationFn: (rule: { version: string | null; steps: string[][] }) =>
      dashboardApi.saveAlertRule(org, kind, rule),
    onSuccess: useRefreshChannels(org),
  })
}
