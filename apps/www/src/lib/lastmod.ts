/**
 * When each page last changed, for the sitemap's `<lastmod>`: the date of the newest commit that
 * touched the files the page is built from. A build date would mark every page as changed on every
 * deploy, and search engines stop trusting a `lastmod` that always moves.
 */

/** Paths relative to `apps/www`, per page path, beyond the page's own `.astro` and content file. */
const EXTRA_SOURCES: Record<string, readonly string[]> = {
  '/': ['src/components/home', 'src/assets/product', 'public/video'],
  '/changelog': ['../web/release-notes', '../web/public/whats-new'],
  '/guides': ['src/pages/[guides].astro', 'src/guides', 'src/styles/guide.css'],
}

/** Product pages share a template and keep their copy and screenshots under `product/`. */
const PRODUCT_SOURCES = [
  'src/components/product',
  'src/styles/product.css',
  'src/assets/product/pages',
  'src/content/product/page.ts',
  // The other product pages' names and lines, which each page links to at its foot.
  'src/content/product/menu.ts',
]

/** The files and folders a page is built from: its page file, its copy, and any extras. */
function pageSources(path: string): string[] {
  const name = path === '/' ? 'index' : path.replace(/^\//, '')
  if (path === '/self-host' || path.startsWith('/product/')) {
    const slug = name.replace(/^product\//, '')
    return [`src/pages/${name}.astro`, `src/content/product/${slug}.ts`, ...PRODUCT_SOURCES]
  }
  if (path.startsWith('/guides/')) {
    const slug = name.replace(/^guides\//, '')
    return [`src/pages/guides/[slug].astro`, `src/guides/${slug}.md`, 'src/styles/guide.css']
  }
  const content = path === '/' ? 'home' : name
  return [`src/pages/${name}.astro`, `src/content/${content}.ts`, ...(EXTRA_SOURCES[path] ?? [])]
}

/** Returns the ISO date of the newest commit touching any of the paths, or null if unknown. */
type CommitDate = (paths: readonly string[]) => string | null

/** The page's `<lastmod>` for a sitemap URL, or undefined when git cannot tell (no history). */
export function lastModified(url: string, commitDate: CommitDate): string | undefined {
  const path = new URL(url).pathname.replace(/\/+$/, '') || '/'
  const date = commitDate(pageSources(path))
  return date ? new Date(date).toISOString() : undefined
}
