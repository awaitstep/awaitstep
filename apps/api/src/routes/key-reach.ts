import { Hono } from 'hono'
import type { AppEnv } from '../types.js'

/**
 * What the calling key or signed-in app reaches, by name and slug: its
 * organization, then the projects and workspaces of its own scope. A tool
 * that keeps workflows in folders asks this once to lay them out; nothing
 * here is wider than the scope the request already carries.
 */
export const keyReach = new Hono<AppEnv>()

export const KEY_REACH_IS_A_KEYS = 'This read is for access keys and signed-in apps'

keyReach.get('/reach', async (c) => {
  const key = c.get('apiKey')
  if (!key) return c.json({ error: KEY_REACH_IS_A_KEYS }, 400)
  const places = await c
    .get('db')
    .keyReach(c.get('organizationId'), key.projectScopes, key.workspaceScopes)
  return c.json({ level: key.level, places })
})
