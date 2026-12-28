import type { APIRoute } from 'astro'
import { llmsText } from '../content/llms'
import { listGuides } from '../content/guides'

/** A plain-text summary of the site for AI crawlers and agents (llmstxt.org). */
export const GET: APIRoute = async ({ site }) =>
  new Response(llmsText(site ?? new URL('https://awaitstep.dev'), await listGuides()), {
    headers: { 'content-type': 'text/plain; charset=utf-8' },
  })
