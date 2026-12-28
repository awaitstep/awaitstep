/**
 * The nav's menus and the footer's columns. Each menu is a few columns of links (an icon, a name
 * and a line) and a card beside them; the footer lists the same places, and more, as plain links.
 */
import { API } from './product/api'
import { BUILD } from './product/build'
import { PRODUCT_PAGES } from './product/menu'
import { RUN } from './product/run'
import { SELF_HOST } from './product/self-host'
import { listGuides } from './guides'
import { DOCS_URL, INSTALL_URL, LICENSE_URL, RELEASES_URL, REPO_URL } from './site'

/** /guides is linked only once a guide is published, so the menu never opens an empty page. */
const HAS_GUIDES = (await listGuides()).length > 0

export type IconName =
  'build' | 'run' | 'api' | 'box' | 'server' | 'book' | 'bolt' | 'code' | 'agent' | 'log' | 'github'

interface MenuItem {
  label: string
  href: string
  line: string
  icon: IconName
  /** Left out of the phone menu, which lists the same place already (Docs, the GitHub link). */
  wideOnly?: boolean
}

interface MenuColumn {
  title: string
  items: readonly MenuItem[]
}

export interface NavMenu {
  id: string
  label: string
  columns: readonly MenuColumn[]
  /** The card beside the columns: a screenshot of the product, or the newest change. */
  card: 'product' | 'changelog'
}

const PAGE_ICONS: Record<string, IconName> = {
  [BUILD.path]: 'build',
  [RUN.path]: 'run',
  [API.path]: 'api',
}

export const NAV_MENUS: readonly NavMenu[] = [
  {
    id: 'product',
    label: 'Product',
    card: 'product',
    columns: [
      {
        title: 'What it does',
        items: PRODUCT_PAGES.map((p) => ({
          label: p.name,
          href: p.path,
          line: p.menuLine,
          icon: PAGE_ICONS[p.path] ?? 'build',
        })),
      },
      {
        title: 'Run it yourself',
        items: [
          { label: SELF_HOST.name, href: SELF_HOST.path, line: SELF_HOST.menuLine, icon: 'server' },
          {
            label: 'Install guide',
            href: INSTALL_URL,
            line: 'Up in a few minutes with Docker',
            icon: 'box',
          },
        ],
      },
    ],
  },
  {
    id: 'resources',
    label: 'Resources',
    card: 'changelog',
    columns: [
      {
        title: 'Learn',
        items: [
          {
            label: 'Docs',
            href: DOCS_URL,
            line: 'Build, deploy and run, step by step',
            icon: 'book',
            wideOnly: true,
          },
          {
            label: 'Quickstart',
            href: `${DOCS_URL}/getting-started/quickstart`,
            line: 'Your first workflow, from start to run',
            icon: 'bolt',
          },
          ...(HAS_GUIDES
            ? [
                {
                  label: 'Guides',
                  href: '/guides',
                  line: 'One task each, start to finish',
                  icon: 'book' as const,
                },
              ]
            : []),
          {
            label: 'API reference',
            href: `${DOCS_URL}/api/rest`,
            line: 'Every endpoint and the key it needs',
            icon: 'code',
          },
          {
            label: 'Agent skills',
            href: `${DOCS_URL}/agents/`,
            line: 'Teach your coding agent AwaitStep',
            icon: 'agent',
          },
        ],
      },
      {
        title: 'Follow along',
        items: [
          {
            label: 'Changelog',
            href: '/changelog',
            line: 'What changed, newest first',
            icon: 'log',
          },
          {
            label: 'GitHub',
            href: REPO_URL,
            line: 'The source, issues and releases',
            icon: 'github',
            wideOnly: true,
          },
        ],
      },
    ],
  },
]

/** The nav's plain links, after the menus. The GitHub link and Get started follow them. */
export const NAV_LINKS = [{ label: 'Docs', href: DOCS_URL }] as const

interface FooterColumn {
  title: string
  links: readonly { label: string; href: string }[]
}

export const FOOTER_COLUMNS: readonly FooterColumn[] = [
  {
    title: 'Product',
    links: PRODUCT_PAGES.map((p) => ({ label: p.name, href: p.path })),
  },
  {
    title: 'Run it',
    links: [
      { label: SELF_HOST.name, href: SELF_HOST.path },
      { label: 'Install guide', href: INSTALL_URL },
      { label: 'Upgrading', href: `${DOCS_URL}/installation/upgrading` },
    ],
  },
  {
    title: 'Resources',
    links: [
      { label: 'Docs', href: DOCS_URL },
      { label: 'Quickstart', href: `${DOCS_URL}/getting-started/quickstart` },
      ...(HAS_GUIDES ? [{ label: 'Guides', href: '/guides' }] : []),
      { label: 'API reference', href: `${DOCS_URL}/api/rest` },
      { label: 'Agent skills', href: `${DOCS_URL}/agents/` },
      { label: 'Changelog', href: '/changelog' },
    ],
  },
  {
    title: 'Open source',
    links: [
      { label: 'GitHub', href: REPO_URL },
      { label: 'Releases', href: RELEASES_URL },
      { label: 'Licence', href: LICENSE_URL },
      { label: 'Contributing', href: `${DOCS_URL}/contributing/local-setup` },
    ],
  },
]

/** The line under the footer's wordmark. */
export const FOOTER_LINE = 'Durable workflows you design on a canvas or write in TypeScript.'
