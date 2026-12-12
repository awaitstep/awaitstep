/**
 * The site's /llms.txt (llmstxt.org): what AwaitStep is and where each page and doc lives, in
 * plain Markdown, from the same copy the pages use.
 */
import { CHANGELOG_PAGE } from './changelog'
import { HERO, META } from './home'
import { ALL_PRODUCT_PAGES } from './product/menu'
import { DOCS_URL, INSTALL_URL, REPO_URL } from './site'

export function llmsText(site: URL): string {
  const page = (path: string) => new URL(path, site).toString()
  return [
    '# AwaitStep',
    '',
    `> ${HERO.title} ${HERO.titleSecond} ${META.description}`,
    '',
    '## Pages',
    '',
    `- [Home](${page('/')}): ${HERO.line}`,
    ...ALL_PRODUCT_PAGES.map((p) => `- [${p.name}](${page(p.path)}): ${p.description}`),
    `- [Changelog](${page('/changelog')}): ${CHANGELOG_PAGE.description}`,
    '',
    '## Docs',
    '',
    `- [Documentation](${DOCS_URL}): building workflows, nodes, the API and agents`,
    `- [Self-host](${INSTALL_URL}): run AwaitStep with Docker`,
    `- [Source](${REPO_URL}): the open-source repository, AGPL-3.0`,
    '',
  ].join('\n')
}
