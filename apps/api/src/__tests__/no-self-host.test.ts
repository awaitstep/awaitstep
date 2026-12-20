import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { createSqliteApp, seedAcme } from './sqlite-app.js'

// An app built without the self-hosted extension — a hosted service — has
// none of Instance settings: no tables, no routes, no facts, no rules.

const SRC = fileURLToPath(new URL('..', import.meta.url))
// The self-hosted entry points are the only core files that wire it in.
const WIRING = new Set([
  'entry/serve.ts',
  // The self-host entry's setup, shared by its main process and workers.
  'entry/serve-setup.ts',
  'entry/dev.ts',
  'entry/worker.ts',
])
// `from '…self-host…'` or `import('…self-host…')`: a module, not a word in a string.
const SELF_HOST_IMPORT = /(?:from\s+|import\s*\(\s*)['"][^'"]*\/self-host[^'"]*['"]/

function sources(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name)
    if (statSync(path).isDirectory()) {
      return name === '__tests__' || name === 'self-host' ? [] : sources(path)
    }
    return /\.tsx?$/.test(name) ? [path] : []
  })
}

describe('an app without the self-hosted extension', () => {
  it('migrates no instance table and no instance column', async () => {
    const h = createSqliteApp()
    const tables = h.sqlite
      .prepare(`select name from sqlite_master where type = 'table' and name like 'instance%'`)
      .all()
    expect(tables).toEqual([])
    const columns = h.sqlite.prepare(`select name from pragma_table_info('user')`).all()
    const names = columns.map((c) => (c as { name: string }).name)
    expect(names.filter((name) => /instance/i.test(name))).toEqual([])
  })

  it('states no instance facts and serves no instance routes', async () => {
    const h = createSqliteApp()
    await seedAcme(h)
    const shown = await (await h.app.request('/api/instance')).json()
    expect(shown).toEqual({ features: [], disabled: [] })
    for (const path of [
      '/api/ext/instance/me',
      '/api/ext/instance/settings',
      '/api/instance/settings',
      '/api/instance/registry',
    ]) {
      expect((await h.app.request(path, h.as('u-ama'))).status, path).toBe(404)
    }
  })

  it('is what every core module builds: only the self-hosted entries import self-host code', () => {
    const importers = sources(SRC)
      .filter((path) => SELF_HOST_IMPORT.test(readFileSync(path, 'utf8')))
      .map((path) => relative(SRC, path))
      .filter((path) => !WIRING.has(path))
    expect(importers).toEqual([])
  })
})
