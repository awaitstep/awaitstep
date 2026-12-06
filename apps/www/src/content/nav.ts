/**
 * The nav's menus and the footer's columns. Each menu is a few columns of links (an icon, a name
 * and a line) and a card beside them; the footer lists the same places, and more, as plain links.
 */
import { API } from './product/api'
import { BUILD } from './product/build'
import { PRODUCT_PAGES } from './product/menu'
import { RUN } from './product/run'
import { SELF_HOST } from './product/self-host'
import { APP_URL, DOCS_URL, INSTALL_URL, LICENSE_URL, RELEASES_URL, REPO_URL } from './site'

export type IconName =
  | 'build'
  | 'run'
  | 'api'
  | 'cloud'
  | 'server'
  | 'book'
  | 'bolt'
  | 'code'
  | 'agent'
  | 'log'
  | 'github'

interface MenuItem {
  label: string
  href: string
  line: string
  icon: IconName
  /** Left out of the phone menu, which lists the same place already (Pricing, the GitHub link). */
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
        title: 'Run it your way',
        items: [
          {
            label: 'Cloud',
            href: '/pricing',
            line: 'Hosted for you, nothing to run',
            icon: 'cloud',
            wideOnly: true,
          },
          { label: SELF_HOST.name, href: SELF_HOST.path, line: SELF_HOST.menuLine, icon: 'server' },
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
          },
          {
            label: 'Quickstart',
            href: `${DOCS_URL}/getting-started/quickstart`,
            line: 'Your first workflow, from start to run',
            icon: 'bolt',
          },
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

/** The nav's plain links, after the menus. The GitHub link and Sign in follow them. */
export const NAV_LINKS = [{ label: 'Pricing', href: '/pricing' }] as const

interface FooterColumn {
  title: string
  links: readonly { label: string; href: string }[]
}

export const FOOTER_COLUMNS: readonly FooterColumn[] = [
  {
    title: 'Product',
    links: [
      ...PRODUCT_PAGES.map((p) => ({ label: p.name, href: p.path })),
      { label: 'Pricing', href: '/pricing' },
    ],
  },
  {
    title: 'Run it',
    links: [
      { label: 'AwaitStep Cloud', href: APP_URL },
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
export const FOOTER_LINE = 'Durable workflows you draw on a canvas or write in TypeScript.'
