/**
 * Whose notification channels a page shows: an organization's, or those of
 * someone else whose API answers the same requests at paths of its own.
 */
export interface ChannelHome {
  /** Its own among the cached reads. */
  key: string
  /** Under a dialog's title. */
  name: string
  /** What the page reads, and what it changes: the paths before `/notification-…`. */
  reads: string
  writes: string
  /** Ends every request, `?` included. */
  query: string
  /** Alerts it chose nothing for may go to a default set by someone else. */
  followsDefaults: boolean
}

export function organizationChannels(org: { slug: string; name: string }): ChannelHome {
  return {
    key: org.slug,
    name: org.name,
    reads: '/org-page',
    writes: '',
    query: `?org=${encodeURIComponent(org.slug)}`,
    followsDefaults: true,
  }
}
