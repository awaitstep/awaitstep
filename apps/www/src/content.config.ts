/**
 * The how-to guides: one Markdown file per guide in `src/guides/`, its file name the URL slug
 * (`self-host-docker-mcp.md` is /guides/self-host-docker-mcp). A guide marked `draft` shows only on
 * the dev server, so one can be reviewed in place before it ships.
 */
import { defineCollection, z } from 'astro:content'
import { glob } from 'astro/loaders'

const guides = defineCollection({
  loader: glob({ pattern: '*.md', base: './src/guides' }),
  schema: z.object({
    /** Phrased as the search it answers ("Move a Cloudflare Workflow to AwaitStep"). */
    title: z.string().max(70),
    /** The search result's line under the title. */
    description: z.string().max(155),
    /** The day it first shipped, and the day its steps were last run again. */
    date: z.coerce.date(),
    updated: z.coerce.date().optional(),
    /** Its place on /guides, lowest first. */
    order: z.number().int(),
    /** The tool or task it is about, shown above its title on /guides ("n8n"). */
    topic: z.string().max(30),
    /** Its picture on /guides: a screenshot in `public/`, by site path. */
    thumb: z.string().startsWith('/'),
    draft: z.boolean().default(false),
  }),
})

export const collections = { guides }
