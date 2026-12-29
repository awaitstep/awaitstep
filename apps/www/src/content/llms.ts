/**
 * The site's /llms.txt (llmstxt.org): what AwaitStep is and where each page and doc lives, in
 * plain Markdown, from the same copy the pages use.
 */
import { CHANGELOG_PAGE } from './changelog'
import { GUIDES_PAGE, type Guide } from './guides'
import { HERO, META } from './home'
import { ALL_PRODUCT_PAGES } from './product/menu'
import { DOCS_URL, INSTALL_URL, REPO_URL } from './site'

export function llmsText(site: URL, guides: readonly Guide[]): string {
  const page = (path: string) => new URL(path, site).toString()
  return [
    '# AwaitStep',
    '',
    `> ${HERO.title} ${HERO.titleSecond}. ${META.description}`,
    '',
    '## Pages',
    '',
    `- [Home](${page('/')}): ${HERO.line}`,
    ...ALL_PRODUCT_PAGES.map((p) => `- [${p.name}](${page(p.path)}): ${p.description}`),
    `- [Changelog](${page('/changelog')}): ${CHANGELOG_PAGE.description}`,
    '',
    ...(guides.length > 0
      ? [
          '## Guides',
          '',
          `- [All guides](${page('/guides')}): ${GUIDES_PAGE.line}`,
          ...guides.map(
            (g) => `- [${g.data.title}](${page(`/guides/${g.id}`)}): ${g.data.description}`,
          ),
          '',
        ]
      : []),
    '## Docs',
    '',
    `- [Documentation](${DOCS_URL}): building workflows, nodes, the API and agents`,
    `- [Assistant](${DOCS_URL}/agents/assistant): Steppy builds a workflow in the app from your description, on a model you connect`,
    `- [Self-host](${INSTALL_URL}): run AwaitStep with Docker`,
    `- [Source](${REPO_URL}): the open-source repository, AGPL-3.0`,
    '',
  ].join('\n')
}
