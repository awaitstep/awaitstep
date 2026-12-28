import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import type { AlertKind, ChannelFields, ChannelKind } from '@awaitstep/ir'
import type { ChannelHome } from '../../lib/channel-home'
import { dashboardApi, type AlertRuleChange } from '../../lib/dashboard-api'
import { dashKeys, invalidateAll } from './keys'

// A Notifications page (an organization's, or an extension's of the same shape):
// channels, and which of them each alert goes to.

export function useChannels(home: ChannelHome) {
  return useQuery({
    queryKey: dashKeys.notificationChannels(home.key),
    queryFn: () => dashboardApi.listNotificationChannels(home),
  })
}

/** The kinds that can be added here. */
export function useChannelKinds(home: ChannelHome) {
  return useQuery({
    queryKey: dashKeys.notificationChannelOptions(home.key),
    queryFn: () => dashboardApi.getChannelOptions(home).then((res) => res.kinds),
  })
}

export function useChannel(home: ChannelHome, id: string) {
  return useQuery({
    queryKey: dashKeys.notificationChannel(home.key, id, 'details'),
    queryFn: () => dashboardApi.getNotificationChannel(home, id),
    // Its form starts from what is saved now, not from an earlier visit.
    gcTime: 0,
  })
}

export function useChannelMessages(home: ChannelHome, id: string) {
  return useQuery({
    queryKey: dashKeys.notificationChannel(home.key, id, 'messages'),
    queryFn: () => dashboardApi.listChannelMessages(home, id).then((res) => res.data),
  })
}

/** What deleting a channel changes. */
export function useChannelRemoval(home: ChannelHome, id: string) {
  return useQuery({
    queryKey: dashKeys.notificationChannel(home.key, id, 'removal'),
    queryFn: () => dashboardApi.getChannelRemoval(home, id),
    gcTime: 0,
  })
}

export function useAlertRules(home: ChannelHome) {
  return useQuery({
    queryKey: dashKeys.notificationRules(home.key),
    queryFn: () => dashboardApi.listAlertRules(home).then((res) => res.data),
  })
}

/** One alert's steps, and every channel it could use. */
export function useAlertRule(home: ChannelHome, kind: AlertKind) {
  return useQuery({
    queryKey: dashKeys.notificationRule(home.key, kind),
    queryFn: () => dashboardApi.getAlertRule(home, kind),
    gcTime: 0,
  })
}

/** The list and the rules, which name channels; nothing waits for them. */
function useRefreshChannels(home: ChannelHome) {
  const client = useQueryClient()
  return () =>
    void invalidateAll(client, [
      dashKeys.notificationChannels(home.key),
      dashKeys.notificationRules(home.key),
    ])
}

export function useCreateChannel(home: ChannelHome) {
  return useMutation({
    meta: { toast: { success: 'Channel added', error: 'Couldn’t add the channel' } },
    mutationFn: (input: {
      kind: ChannelKind
      name: string
      fields: ChannelFields
      failures: boolean
    }) => dashboardApi.createNotificationChannel(home, input),
    onSuccess: useRefreshChannels(home),
  })
}

export function useUpdateChannel(home: ChannelHome) {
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
    }) => dashboardApi.updateNotificationChannel(home, id, change),
    onSuccess: useRefreshChannels(home),
  })
}

export function useDeleteChannel(home: ChannelHome) {
  return useMutation({
    meta: { toast: { success: 'Channel deleted', error: 'Couldn’t delete the channel' } },
    mutationFn: (id: string) => dashboardApi.deleteNotificationChannel(home, id),
    onSuccess: useRefreshChannels(home),
  })
}

/** A test through a channel not saved yet. */
export function useTestNewChannel(home: ChannelHome) {
  return useMutation({
    // How it went is said beside the button.
    meta: { toast: { success: null, error: 'Couldn’t send the test' } },
    mutationFn: (input: { kind: ChannelKind; fields: ChannelFields }) =>
      dashboardApi.testNewChannel(home, input),
  })
}

/** A test through a saved channel; `fields` typed over it are sent with, not saved. */
export function useTestChannel(home: ChannelHome) {
  const client = useQueryClient()
  return useMutation({
    meta: { toast: { success: null, error: 'Couldn’t send the test' } },
    mutationFn: ({ id, fields }: { id: string; fields?: ChannelFields }) =>
      dashboardApi.testChannel(home, id, { fields }),
    onSuccess: () => void invalidateAll(client, [dashKeys.notificationChannels(home.key)]),
  })
}

export function useNewChannelSecret(home: ChannelHome) {
  return useMutation({
    meta: { toast: { success: 'New secret made', error: 'Couldn’t make a new secret' } },
    mutationFn: (id: string) => dashboardApi.newChannelSecret(home, id),
  })
}

export function useSaveAlertRule(home: ChannelHome, kind: AlertKind) {
  return useMutation({
    meta: { toast: { success: 'Alert saved', error: 'Couldn’t save the alert' } },
    mutationFn: (rule: AlertRuleChange) => dashboardApi.saveAlertRule(home, kind, rule),
    onSuccess: useRefreshChannels(home),
  })
}
