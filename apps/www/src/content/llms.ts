/**
 * The site's /llms.txt (llmstxt.org): what AwaitStep is and where each page and doc lives, in
 * plain Markdown, from the same copy the pages use.
 */
import { CHANGELOG_PAGE } from './changelog'
import { HERO, META } from './home'
import { PRICING_PAGE } from './pricing'
import { ALL_PRODUCT_PAGES } from './product/menu'
import { DOCS_URL, INSTALL_URL, REPO_URL } from './site'

export function llmsText(site: URL): string {
  const page = (path: string) => new URL(path, site).toString()
  const { before, accent, after } = HERO.titleSecond
  return [
    '# AwaitStep',
    '',
    `> ${HERO.title} ${before}${accent}${after} ${META.description}`,
    '',
    '## Pages',
    '',
    `- [Home](${page('/')}): ${HERO.line}`,
    ...ALL_PRODUCT_PAGES.map((p) => `- [${p.name}](${page(p.path)}): ${p.description}`),
    `- [Pricing](${page('/pricing')}): ${PRICING_PAGE.description}`,
    `- [Changelog](${page('/changelog')}): ${CHANGELOG_PAGE.description}`,
    '',
    '## Docs',
    '',
    `- [Documentation](${DOCS_URL}): building workflows, nodes, the API and agents`,
    `- [Self-host](${INSTALL_URL}): run the open-source edition with Docker`,
    `- [Source](${REPO_URL}): the open-source repository, AGPL-3.0`,
    '',
  ].join('\n')
}
