/**
 * The product pages as the site links to them: the nav's Product menu (each page with its line
 * and a link to each of its topics), the footer and llms.txt. Built from the pages' own copy, so a
 * renamed topic or a new one shows in the menu without a second list to keep in step.
 */
import { API } from './api'
import { BUILD } from './build'
import type { ProductPageCopy } from './page'
import { RUN } from './run'
import { SELF_HOST } from './self-host'

interface MenuLink {
  label: string
  href: string
}

interface MenuEntry extends MenuLink {
  line: string
  /** Links to the page's topics, by their ids. */
  topics: readonly MenuLink[]
}

/** The product pages, in menu order. */
const PRODUCT_PAGES: readonly ProductPageCopy[] = [BUILD, RUN, API]

/** Every page the Product menu, the footer and llms.txt list, the self-hosted edition last. */
export const ALL_PRODUCT_PAGES: readonly ProductPageCopy[] = [...PRODUCT_PAGES, SELF_HOST]

function entry(page: ProductPageCopy): MenuEntry {
  return {
    label: page.name,
    href: page.path,
    line: page.menuLine,
    topics: page.topics.map((t) => ({ label: t.name, href: `${page.path}#${t.id}` })),
  }
}

/** The menu's first column: what AwaitStep does. */
export const PRODUCT_MENU: readonly MenuEntry[] = PRODUCT_PAGES.map(entry)

/** The menu's second column: where it runs. */
export const EDITION_MENU: readonly MenuEntry[] = [
  { label: 'Cloud', href: '/pricing', line: 'Hosted for you, nothing to run', topics: [] },
  { ...entry(SELF_HOST), topics: [] },
]
