import type { APIRoute } from 'astro'
import { isProductionSite } from '../content/site'

/**
 * On the production site every crawler may read every page; the sitemap lists them. A staging or
 * preview build turns every crawler away.
 */
export const GET: APIRoute = ({ site }) =>
  new Response(
    (isProductionSite(site)
      ? ['User-agent: *', 'Allow: /', '', `Sitemap: ${new URL('/sitemap-index.xml', site)}`, '']
      : ['User-agent: *', 'Disallow: /', '']
    ).join('\n'),
    { headers: { 'content-type': 'text/plain; charset=utf-8' } },
  )
