import type {
  InboxCounts,
  InboxNotification as ApiInboxNotification,
  NotificationKind,
  ReleaseItem,
  ReleaseTag,
} from '@awaitstep/ir'

// Dashboard types for the Inbox and What's new. A notification is the API's
// (`@awaitstep/ir`), its link resolved to a path in this org; so is a release.

export type { InboxCounts, NotificationKind }

export type InboxNotification = Omit<ApiInboxNotification, 'link'> & {
  /** "See runs" → the runs page. */
  link?: { label: string; href: string }
}

/** The Inbox as a hook gives it: the newest rows and the pills' counts over every row. */
export interface InboxList {
  list: InboxNotification[]
  counts: InboxCounts
}

export type { ReleaseTag }

export type Release = Omit<ReleaseItem, 'link' | 'image'> & {
  /** Absent when it points at a page the instance switches off. */
  link?: { label: string; href: string }
  image?: { src: string; alt: string }
}

/** What's new: every release, and when the viewer last looked (null: never). */
export interface ReleaseFeed {
  releases: Release[]
  lastVisit: string | null
}
