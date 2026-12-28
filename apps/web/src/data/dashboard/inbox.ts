import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { defineToast } from '../../lib/action-toast'
import { useEffect } from 'react'
import { dashboardApi } from '../../lib/dashboard-api'
import { releaseFeed } from '../../lib/release-feed'
import type { InboxList, ReleaseFeed } from '../../types/dashboard/inbox'
import { useDisabledFeatures } from '../../lib/feature-switches'
import { inboxNotification } from './inbox-links'
import { dashKeys, invalidateAll } from './keys'
import { setRailUnread, setRailWhatsNew } from './rail-cache'

/** How often an open dashboard looks for new notifications (D-B8-9). */
const INBOX_REFRESH_MS = 60_000

/**
 * The viewer's Inbox in this org, with the pills' counts; the rail counts its
 * unread rows. On the API it refreshes every minute and on focus.
 */
export function useNotifications(org: string) {
  const disabled = useDisabledFeatures()
  const client = useQueryClient()
  return useQuery({
    queryKey: dashKeys.notifications(org),
    queryFn: async ({ signal }): Promise<InboxList> => {
      const page = await dashboardApi.listNotifications(org)
      // Overtaken by a newer read, it has an older count.
      if (!signal.aborted) await setRailUnread(client, org, page.counts.unread)
      return {
        list: page.data.map((n) => inboxNotification(org, n, disabled)),
        counts: page.counts,
      }
    },
    ...{
      refetchInterval: INBOX_REFRESH_MS,
      refetchOnWindowFocus: true,
    },
  })
}

/**
 * The rail's markers: the Inbox's unread count and What's new's dot, one
 * small read every minute and on focus. Never what is behind them: that is
 * fetched when it opens. While the Inbox is open its list keeps the count,
 * so the rail does not ask too.
 */
export function useRailMarkers(org: string, inboxOpen: boolean) {
  return useQuery({
    queryKey: dashKeys.rail(org),
    queryFn: () => dashboardApi.getRailMarkers(org),
    // Opened by its own link, the Inbox still needs the rail's first answer.
    enabled: (query) => !inboxOpen || query.state.data === undefined,
    refetchInterval: INBOX_REFRESH_MS,
    refetchOnWindowFocus: true,
  })
}

/** Whether there is an Assistant to open, as the rail last read it: asks nothing itself. */
export function useHasAssistant(org: string): boolean {
  const markers = useQuery({
    queryKey: dashKeys.rail(org),
    queryFn: () => dashboardApi.getRailMarkers(org),
    enabled: false,
  })
  return markers.data?.assistant ?? false
}

export function useMarkNotificationRead(org: string) {
  const client = useQueryClient()
  return useMutation({
    // Following a notification's link marks it read; its dot going is the answer.
    meta: { toast: { success: null, error: 'Couldn’t mark the notification as read' } },
    mutationFn: async (id: string) => {
      await dashboardApi.markNotificationRead(org, id)
    },
    onSuccess: () => invalidateAll(client, [dashKeys.notifications(org)]),
  })
}

export function useMarkAllNotificationsRead(org: string) {
  const client = useQueryClient()
  return useMutation({
    meta: { toast: { success: 'All marked as read', error: 'Couldn’t mark everything as read' } },
    mutationFn: async () => {
      await dashboardApi.markAllNotificationsRead(org)
    },
    onSuccess: () => invalidateAll(client, [dashKeys.notifications(org)]),
  })
}

/**
 * Approve or Decline from the Inbox, by the request's id: the asker's role
 * and their "Asked …" change too.
 */
export function useDecideEditRequest(org: string) {
  const client = useQueryClient()
  return useMutation({
    meta: {
      toast: defineToast<{ id: string; decision: 'approve' | 'decline' }>({
        success: (v) => (v.decision === 'approve' ? 'Request approved' : 'Request declined'),
        error: (v) => `Couldn’t ${v.decision} the request`,
      }),
    },
    mutationFn: async ({ id, decision }: { id: string; decision: 'approve' | 'decline' }) => {
      await dashboardApi.decideAccessRequest(id, decision)
    },
    onSuccess: () =>
      invalidateAll(client, [
        dashKeys.notifications(org),
        dashKeys.inOrg('workspaces', org),
        dashKeys.inOrg('setup', org),
        dashKeys.inOrg('members', org),
        // Org Members' "Has access to" and the access editor.
        dashKeys.orgMembers(org),
        dashKeys.inOrg('requests', org),
        dashKeys.scope(),
      ]),
  })
}

/**
 * What's new's notes, fetched each time it opens and not again while it is
 * open: "New to you" stays as it was then.
 */
export function useReleases(org: string) {
  return useQuery({
    queryKey: dashKeys.releases(),
    queryFn: () => dashboardApi.listReleases(),
    select: (list): ReleaseFeed => releaseFeed(org, list),
    gcTime: 0,
    staleTime: Infinity,
    refetchOnWindowFocus: false,
  })
}

function useMarkReleasesSeen() {
  const client = useQueryClient()
  return useMutation({
    // Recorded when What's new closes, not clicked (D-AT-2).
    meta: { toast: 'silent' },
    mutationFn: (seen: string[]) => dashboardApi.recordReleaseVisit(seen),
    // The write answers what the dot becomes.
    onSuccess: ({ whatsNew }) => setRailWhatsNew(client, whatsNew),
  })
}

/**
 * Records the visit — and the notes it showed (`shown`, their ids) — once
 * What's new closes, however it closes: Got it, Escape, a note's link or
 * Back. Until then the sheet keeps its "New to you". Nothing is recorded for
 * notes that never loaded (`shown` undefined).
 */
export function useRecordReleasesVisit(shown: readonly string[] | undefined) {
  const { mutate } = useMarkReleasesSeen()
  const key = shown?.join('\n')
  // Unmounting is the one moment every way of closing shares: a genuine side effect.
  useEffect(() => {
    if (key === undefined) return
    return () => mutate(key ? key.split('\n') : [])
  }, [key, mutate])
}
