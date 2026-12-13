import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { eq } from 'drizzle-orm'
import type { CreateLibraryItemData, LibraryFileWrite } from '../library-types.js'
import {
  type Harness,
  d1Harness,
  pgHarness,
  seed,
  sqliteHarness,
} from './fixtures/workspaces-db.js'

vi.setConfig({ testTimeout: 30_000, hookTimeout: 30_000 })

// A write to a library item's working copy: the caps, the read-only rule of
// a published folder and the usage rows all ride in the write's own unit.

const CONVENTION = { importPrefix: '#modules/', codeExtensions: ['ts', 'js'] }
const LIMITS = { maxFiles: 3, maxTotalBytes: 100 }

function item(id: string, over: Partial<CreateLibraryItemData> = {}): CreateLibraryItemData {
  return {
    id,
    projectId: 'p-101',
    workspaceId: 'ws-sales',
    kind: 'module',
    slug: id,
    name: id,
    description: '',
    createdBy: 'u-ama',
    files: [],
    ...over,
  }
}

describe.each([
  ['sqlite', sqliteHarness],
  ['pg', pgHarness],
  ['d1', d1Harness],
])('library file writes on %s', (_name, makeHarness) => {
  let h: Harness & { dispose?: () => Promise<void> }

  beforeEach(async () => {
    h = await makeHarness()
    await seed(h)
    await h.adapter.createLibraryItem(item('lib'), 200)
  })

  afterEach(async () => {
    await h.dispose?.()
  })

  const file = (path: string, source = 'export {}', itemId = 'lib') => ({
    id: `${itemId}:${path}:${source.length}`,
    itemId,
    path,
    source,
    hash: `hash-of-${source}`,
    size: source.length,
  })
  const write = (
    path: string,
    source = 'export {}',
    extra: Partial<Omit<LibraryFileWrite, 'file'>> = {},
  ) =>
    h.adapter.writeLibraryFile({ file: file(path, source), mode: 'put', limits: LIMITS, ...extra })
  const sources = async (itemId = 'lib') =>
    Object.fromEntries((await h.adapter.listLibraryFiles(itemId)).map((f) => [f.path, f.source]))
  const usedSlugs = async (itemId = 'lib') =>
    (
      await h.db
        .select({ slug: h.schema.libraryUsages.slug })
        .from(h.schema.libraryUsages)
        .where(eq(h.schema.libraryUsages.consumerItemId, itemId))
    )
      .map((row: { slug: string }) => row.slug)
      .sort()
  const importing = (...slugs: string[]) =>
    slugs.map((slug) => `import '#modules/${slug}'`).join('\n')

  describe('the write’s own precondition', () => {
    it('creates only where the path is free, replaces only what is stored, and puts either way', async () => {
      const created = await write('a.ts', 'one', { mode: 'create' })
      expect(created).toMatchObject({ itemId: 'lib', path: 'a.ts', hash: 'hash-of-one', size: 3 })
      expect(Object.keys(created!).sort()).toEqual([
        'createdAt',
        'hash',
        'id',
        'itemId',
        'path',
        'size',
        'updatedAt',
      ])
      expect(await write('a.ts', 'two', { mode: 'create' })).toBeNull()
      expect(await write('b.ts', 'x', { mode: { replace: '*' } })).toBeNull()
      expect(await write('a.ts', 'two', { mode: { replace: 'hash-of-other' } })).toBeNull()
      expect(await sources()).toEqual({ 'a.ts': 'one' })

      expect((await write('a.ts', 'two', { mode: { replace: 'hash-of-one' } }))?.hash).toBe(
        'hash-of-two',
      )
      expect((await write('a.ts', 'three', { mode: { replace: '*' } }))?.hash).toBe('hash-of-three')
      // A put keeps the stored row's id and creation time.
      const replaced = await write('a.ts', 'four')
      expect(replaced).toMatchObject({ id: created!.id, createdAt: created!.createdAt })
      expect((await write('b.ts', 'new'))?.path).toBe('b.ts')
      expect(await sources()).toEqual({ 'a.ts': 'four', 'b.ts': 'new' })
    })

    it('writes nothing for an item that is gone', async () => {
      expect(
        await h.adapter.writeLibraryFile({
          file: file('a.ts', 'x', 'nope'),
          mode: 'put',
          limits: LIMITS,
        }),
      ).toBeNull()
    })
  })

  describe('the item’s caps, in the write', () => {
    it('refuses a file past the count, but still replaces one of the stored', async () => {
      for (const path of ['a.ts', 'b.ts', 'c.ts']) expect(await write(path, 'x')).not.toBeNull()
      expect(await write('d.ts', 'x')).toBeNull()
      expect(await write('d.ts', 'x', { mode: 'create' })).toBeNull()
      expect(await write('c.ts', 'yy')).toMatchObject({ size: 2 })
      expect(await write('c.ts', 'zzz', { mode: { replace: 'hash-of-yy' } })).toMatchObject({
        size: 3,
      })
      expect(Object.keys(await sources())).toEqual(['a.ts', 'b.ts', 'c.ts'])
    })

    it('still replaces a file of an item that is already past the count', async () => {
      // A restore writes a version's files without the cap, so an item can sit above it.
      await h.adapter.restoreLibraryVersion({
        item: { itemId: 'lib', projectId: 'p-101', workspaceId: 'ws-sales' },
        expectedSeq: 0,
        files: ['a.ts', 'b.ts', 'c.ts', 'd.ts'].map((path) => file(path, 'x')),
        imports: [],
        convention: CONVENTION,
      })
      expect(await write('a.ts', 'yy')).toMatchObject({ size: 2 })
      expect(await write('a.ts', 'zzz', { mode: { replace: '*' } })).toMatchObject({ size: 3 })
      expect(await write('e.ts', 'x')).toBeNull()
    })

    it('refuses bytes past the total, counting the replaced file once', async () => {
      expect(await write('a.ts', 'x'.repeat(60))).not.toBeNull()
      expect(await write('b.ts', 'x'.repeat(41))).toBeNull()
      expect(await write('b.ts', 'x'.repeat(40))).not.toBeNull()
      // Replacing a.ts frees its 60 bytes: 61 would break the cap, 60 does not.
      expect(await write('a.ts', 'y'.repeat(61))).toBeNull()
      expect(await write('a.ts', 'y'.repeat(61), { mode: { replace: '*' } })).toBeNull()
      expect((await write('a.ts', 'y'.repeat(60)))?.size).toBe(60)
    })

    it('counts only this item’s files', async () => {
      await h.adapter.createLibraryItem(item('other'), 200)
      for (const path of ['a.ts', 'b.ts', 'c.ts']) {
        await h.adapter.writeLibraryFile({
          file: file(path, 'x', 'other'),
          mode: 'put',
          limits: LIMITS,
        })
      }
      expect(await write('a.ts', 'x')).not.toBeNull()
    })
  })

  it('writes nothing into a version folder once that version is published', async () => {
    expect(await write('1.0.0/template.ts', 'draft', { versionFolder: '1.0.0' })).not.toBeNull()
    await h.adapter.publishLibraryVersion(
      {
        id: 'lib@1.0.0',
        item: { itemId: 'lib', projectId: 'p-101', workspaceId: 'ws-sales' },
        version: '1.0.0',
        expectedSeq: 0,
        files: [{ path: 'template.ts', source: 'draft', hash: 'h', size: 5 }],
        imports: [],
        publishedBy: 'u-ama',
        removePaths: ['1.0.0/template.ts'],
        rewrite: null,
        convention: CONVENTION,
      },
      3,
    )
    for (const mode of ['create', 'put', { replace: '*' }] as const) {
      expect(await write('1.0.0/template.ts', 'late', { versionFolder: '1.0.0', mode })).toBeNull()
    }
    expect(await sources()).toEqual({})
    expect(await write('1.0.1/template.ts', 'next', { versionFolder: '1.0.1' })).not.toBeNull()
  })

  describe('usage rows, in the write’s unit', () => {
    const change = (added: string[], removed: string[] | null = []) => ({
      imports: { ...CONVENTION, added, removed },
    })

    it('records what the file imports with the file, and nothing when the write is refused', async () => {
      await write('a.ts', importing('fmt', 'dates'), change(['fmt', 'dates', 'fmt']))
      expect(await usedSlugs()).toEqual(['dates', 'fmt'])
      const refused = await write('a.ts', importing('late'), {
        mode: { replace: 'hash-of-stale' },
        ...change(['late'], ['fmt', 'dates']),
      })
      expect(refused).toBeNull()
      expect(await usedSlugs()).toEqual(['dates', 'fmt'])
    })

    it('drops a slug the file stopped importing only when nothing else of the item imports it', async () => {
      await write('a.ts', importing('fmt', 'dates'), change(['fmt', 'dates']))
      await write('b.ts', `import x from "#modules/fmt/sub"`, change(['fmt']))
      await write('a.ts', importing('dates'), change([], ['fmt']))
      // b.ts still imports a subpath of it.
      expect(await usedSlugs()).toEqual(['dates', 'fmt'])
      await write('b.ts', 'export {}', change([], ['fmt']))
      expect(await usedSlugs()).toEqual(['dates'])
    })

    // A save that is not pinned to what it read may land on a file someone changed since: what
    // it read says nothing about which imports it removes.
    it('judges every row on what is stored when the caller cannot say what the file stopped importing', async () => {
      await write('a.ts', importing('fmt'), change(['fmt']))
      await write('b.ts', importing('dates'), change(['dates']))
      // Someone else's save added an import this writer never read.
      await write('a.ts', importing('fmt', 'late'), change(['late']))
      // Told nothing was removed, the row for what it overwrote stays behind.
      await write('a.ts', importing('fmt'), change(['fmt'], []))
      expect(await usedSlugs()).toEqual(['dates', 'fmt', 'late'])
      // Told it cannot know, the unit clears it, and keeps what is still imported.
      await write('a.ts', importing('fmt'), change(['fmt'], null))
      expect(await usedSlugs()).toEqual(['dates', 'fmt'])
    })

    it('never takes a longer slug, or a file that is not code, for an import', async () => {
      await write('a.ts', importing('lead'), change(['lead']))
      await write('b.ts', importing('lead-scoring'), change(['lead-scoring']))
      await write('notes.md', importing('lead'))
      await write('a.ts', 'export {}', change([], ['lead']))
      expect(await usedSlugs()).toEqual(['lead-scoring'])
    })

    it('keeps a slug a kept version still imports', async () => {
      await write('a.ts', importing('fmt'), change(['fmt']))
      await h.adapter.publishLibraryVersion(
        {
          id: 'lib@1.0.0',
          item: { itemId: 'lib', projectId: 'p-101', workspaceId: 'ws-sales' },
          version: '1.0.0',
          expectedSeq: 0,
          files: [{ path: 'a.ts', source: importing('fmt'), hash: 'h', size: 20 }],
          imports: ['fmt'],
          publishedBy: 'u-ama',
          removePaths: [],
          rewrite: null,
          convention: CONVENTION,
        },
        3,
      )
      await write('a.ts', 'export {}', change([], ['fmt']))
      expect(await usedSlugs()).toEqual(['fmt'])
    })

    it('leaves another item’s rows alone', async () => {
      await h.adapter.createLibraryItem(item('other', { usageSlugs: ['fmt'] }), 200)
      await write('a.ts', importing('fmt'), change(['fmt']))
      await write('a.ts', 'export {}', change([], ['fmt']))
      expect(await usedSlugs()).toEqual([])
      expect(await usedSlugs('other')).toEqual(['fmt'])
    })
  })

  describe('a delete', () => {
    it('removes the file, only while it has the expected hash', async () => {
      await write('a.ts', 'one')
      const remove = (expectedHash?: string) =>
        h.adapter.deleteLibraryFile({ itemId: 'lib', path: 'a.ts', expectedHash })
      expect(await remove('hash-of-other')).toBe(false)
      expect(await sources()).toEqual({ 'a.ts': 'one' })
      expect(await remove('hash-of-one')).toBe(true)
      expect(await remove()).toBe(false)
    })

    it('drops the usage rows nothing imports any longer, and keeps them when it removed nothing', async () => {
      const added = (...slugs: string[]) => ({
        imports: { ...CONVENTION, added: slugs, removed: [] },
      })
      await write('a.ts', importing('fmt', 'dates'), added('fmt', 'dates'))
      await write('b.ts', importing('dates'), added('dates'))
      const remove = (path: string, expectedHash?: string) =>
        h.adapter.deleteLibraryFile({ itemId: 'lib', path, expectedHash, imports: CONVENTION })
      expect(await remove('a.ts', 'hash-of-stale')).toBe(false)
      expect(await usedSlugs()).toEqual(['dates', 'fmt'])
      expect(await remove('a.ts')).toBe(true)
      expect(await usedSlugs()).toEqual(['dates'])
      expect(await remove('b.ts')).toBe(true)
      expect(await usedSlugs()).toEqual([])
    })
  })

  it('runs a write that changes imports as one transaction on Postgres, holding the item', async () => {
    if (!h.queries) return
    await write('a.ts', importing('fmt'), {
      imports: { ...CONVENTION, added: ['fmt'], removed: [] },
    })
    h.queries.length = 0
    await write('a.ts', importing('dates'), {
      imports: { ...CONVENTION, added: ['dates'], removed: ['fmt'] },
    })
    expect(h.queries.map((query) => query.split(' ')[0])).toEqual([
      'select',
      'insert',
      'insert',
      'delete',
    ])
    expect(h.queries[0]).toMatch(/for no key update/)
  })
})
