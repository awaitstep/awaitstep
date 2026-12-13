import { Hono } from 'hono'
import { z } from 'zod'
import { decodeNameCursor, paginateByName } from '@awaitstep/db'
import type { MarketplaceCard, MarketplaceFilters } from '@awaitstep/ir'
import { catalogSection, marketplaceFilters } from '../lib/marketplace-catalog.js'
import { namePaginationQuerySchema } from '../lib/pagination.js'
import { zValidator } from '../lib/validation.js'
import type { AppEnv } from '../types.js'
import { readCatalog } from './marketplace.js'

// Resources › Nodes and the canvas marketplace, one route per section.
// Session only, addressed as `?org=`: the API's own catalog is `GET /marketplace`.

export const orgMarketplacePages = new Hono<AppEnv>()

const PAGE = 24

/** The filter bar: Show counts, categories with theirs, and a chosen registry. */
orgMarketplacePages.get('/marketplace/filters', async (c) => {
  // Counts and categories only: nobody's usage is shown, so none is counted.
  const read = await readCatalog(c, { usage: false })
  if ('error' in read) return c.json({ error: read.error }, read.status)
  const filters: MarketplaceFilters = marketplaceFilters(read.catalog, read.chosenRegistry)
  return c.json(filters)
})

const sectionSchema = namePaginationQuerySchema.extend({
  section: z.enum(['installed', 'available']),
  category: z.string().trim().max(100).optional(),
  q: z.string().trim().max(100).optional(),
})

/** One card section, Installed or Available, filtered and a page at a time. */
orgMarketplacePages.get('/marketplace/nodes', zValidator('query', sectionSchema), async (c) => {
  const { section, category, q, cursor, limit = PAGE } = c.req.valid('query')
  const read = await readCatalog(c)
  if ('error' in read) return c.json({ error: read.error }, read.status)
  const cards = catalogSection(read.catalog, {
    installed: section === 'installed',
    category: category || undefined,
    q: q || undefined,
    after: cursor ? decodeNameCursor(cursor) : undefined,
  })
  const page = paginateByName(cards.slice(0, limit + 1), limit)
  const data: MarketplaceCard[] = page.data
  return c.json({ data, nextCursor: page.nextCursor })
})
