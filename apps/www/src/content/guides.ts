/**
 * The /guides page's copy and the list of guides every page reads: the guides index, each guide's
 * page, /llms.txt and the sitemap's dates. Drafts are listed only on the dev server and in preview builds (WWW_SHOW_DRAFTS).
 */
import { getCollection, type CollectionEntry } from 'astro:content'

export const GUIDES_PAGE = {
  title: 'Guides: AwaitStep, step by step',
  description:
    'How-to guides for AwaitStep: self-host it with Docker, connect your agent app over MCP, and move workflows over from other tools.',
  heading: 'Guides',
  line: 'One task each, from start to a working result.',
} as const

export type Guide = CollectionEntry<'guides'>

/** The guides that ship, in their order on /guides. */
export async function listGuides(): Promise<Guide[]> {
  const all = await getCollection(
    'guides',
    (g) => import.meta.env.DEV || import.meta.env.WWW_SHOW_DRAFTS || !g.data.draft,
  )
  return all.sort((a, b) => a.data.order - b.data.order)
}

/** A date as the page shows it: 26 December 2026. */
export function guideDate(date: Date): string {
  return date.toLocaleDateString('en-GB', {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC',
  })
}

/** How many numbered steps (`## 1. …` headings) a guide has, for its row on /guides. */
export function guideStepCount(guide: Guide): number {
  return (guide.rendered?.html.match(/<h2[^>]*>\s*\d+\.\s/g) ?? []).length
}
