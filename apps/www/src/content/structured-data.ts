/**
 * The schema.org data pages embed as JSON-LD. Every URL is absolute on the build's own site, so a
 * staging build never points crawlers at production files.
 */
import type { FaqEntry } from './home'
import { FAQ, META } from './home'
import { REPO_URL } from './site'

type JsonLd = Record<string, unknown>

const CONTEXT = 'https://schema.org'

/** The demo video the home page opens in a dialog. */
const DEMO_VIDEO = {
  name: 'AwaitStep in one minute',
  description:
    'Open a project, a workspace and a workflow, look through its runs, read its TypeScript, switch to the canvas, and deploy it live.',
  uploadDate: '2026-11-22',
  duration: 'PT1M13S',
}

/**
 * The product, as one SoftwareApplication. Only the free, open-source edition carries an offer:
 * Cloud prices are not public yet, and the page must not claim one.
 */
export function softwareApplication(site: URL): JsonLd {
  return {
    '@context': CONTEXT,
    '@type': 'SoftwareApplication',
    name: 'AwaitStep',
    url: new URL('/', site).toString(),
    applicationCategory: 'DeveloperApplication',
    operatingSystem: 'Web, Linux, macOS, Windows (Docker)',
    description: META.description,
    image: new URL('/og/home.png', site).toString(),
    license: 'https://www.gnu.org/licenses/agpl-3.0.html',
    offers: {
      '@type': 'Offer',
      name: 'Self-hosted edition',
      price: '0',
      priceCurrency: 'USD',
      url: new URL('/self-host', site).toString(),
    },
  }
}

/** An inner page about one part of the product, tied to the site and the product by name. */
export function productWebPage(
  site: URL,
  page: { path: string; title: string; description: string },
): JsonLd {
  return {
    '@context': CONTEXT,
    '@type': 'WebPage',
    name: page.title,
    description: page.description,
    url: new URL(page.path, site).toString(),
    isPartOf: { '@type': 'WebSite', name: 'AwaitStep', url: new URL('/', site).toString() },
    about: { '@type': 'SoftwareApplication', name: 'AwaitStep' },
  }
}

/** A FAQPage built from the questions a page shows, word for word. */
export function faqPage(entries: readonly { q: string; a: string }[]): JsonLd {
  return {
    '@context': CONTEXT,
    '@type': 'FAQPage',
    mainEntity: entries.map((f) => ({
      '@type': 'Question',
      name: f.q,
      acceptedAnswer: { '@type': 'Answer', text: f.a },
    })),
  }
}

/** Everything the home page embeds: who we are, the site, the product, the demo and the FAQ. */
export function homeStructuredData(site: URL, faq: readonly FaqEntry[] = FAQ): JsonLd[] {
  const url = (path: string) => new URL(path, site).toString()
  return [
    {
      '@context': CONTEXT,
      '@type': 'Organization',
      name: 'AwaitStep',
      url: url('/'),
      logo: url('/logo.svg'),
      sameAs: [REPO_URL],
    },
    { '@context': CONTEXT, '@type': 'WebSite', name: 'AwaitStep', url: url('/') },
    softwareApplication(site),
    {
      '@context': CONTEXT,
      '@type': 'VideoObject',
      ...DEMO_VIDEO,
      thumbnailUrl: url('/video/demo-poster.jpg'),
      contentUrl: url('/video/demo.mp4'),
    },
    faqPage(faq),
  ]
}
