import { Hono } from 'hono'
import { z } from 'zod'
import { nanoid } from 'nanoid'
import { contentHash } from '@awaitstep/codegen'
import {
  LIBRARY_NODE_ICON_PATH,
  MAX_PROJECT_FILES,
  MAX_PROJECT_FILE_BYTES,
  MAX_PROJECT_TOTAL_BYTES,
  PACKAGE_MANIFEST_PATH,
  findProjectPathCollision,
  isProjectCodePath,
  libraryFilePathError,
  libraryIconError,
  nodeVersionFolder,
  packageManifestWriteErrors,
  projectFileBytes,
  validatePackageManifest,
} from '@awaitstep/ir'
import type { LibraryFileWrite, LibraryImportChange, LibraryKind } from '@awaitstep/db'
import { codeImports, draftFolders } from '../lib/library-check.js'
import {
  LIBRARY_CONVENTIONS as CONVENTIONS,
  LIBRARY_IMPORT_CONVENTION,
  libraryFileRecord,
} from '../lib/library-records.js'
import { etag, requestedHash } from '../lib/project-files.js'
import { zValidator } from '../lib/validation.js'
import type { AppEnv } from '../types.js'

const putFileSchema = z.object({ source: z.string().max(MAX_PROJECT_FILE_BYTES) })

function readOnlyFolder(folder: string): string {
  return `Version ${folder} is published and can’t change. Start a new version from it`
}

export const libraryFiles = new Hono<AppEnv>()

/**
 * The item's tree: the working copy, and — for a custom node — each
 * published version folder, read-only. A module's published versions are
 * its history, read through `/versions`.
 */
libraryFiles.get('/items/:id/project', async (c) => {
  const found = c.get('libraryItem')!
  // A module's versions are its history (none here); a node's arrive without their icon.
  const files = await c.get('db').getLibraryTree(found.item.id, found.item.kind)
  return c.json({ ...CONVENTIONS, kind: found.item.kind, files })
})

/**
 * A node's icon.svg as an image, for `<img>` on the Scripts & nodes page.
 * The SVG was checked on write (`libraryIconError`) and is checked again
 * here; it is served under a policy that runs nothing and loads nothing,
 * so opening the URL directly cannot run script on this origin.
 */
libraryFiles.get('/items/:id/icon', async (c) => {
  const found = c.get('libraryItem')!
  if (found.item.kind !== 'node') return c.json({ error: 'Not found' }, 404)
  const file = await c.get('db').getLibraryFile(found.item.id, LIBRARY_NODE_ICON_PATH)
  if (!file || libraryIconError(file.source)) return c.json({ error: 'Not found' }, 404)
  const tag = etag(file.hash)
  if (c.req.header('If-None-Match') === tag) return c.body(null, 304)
  return c.body(file.source, 200, {
    'Content-Type': 'image/svg+xml',
    'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; sandbox",
    'X-Content-Type-Options': 'nosniff',
    'Cache-Control': 'private, max-age=86400',
    ETag: tag,
  })
})

libraryFiles.get('/items/:id/files/:path{.+}', async (c) => {
  const db = c.get('db')
  const found = c.get('libraryItem')!
  const path = c.req.param('path')
  // A node's published folder is read out of its version row, one file in SQL.
  const folder = found.item.kind === 'node' ? nodeVersionFolder(path) : null
  const inFolder = folder ? path.slice(folder.length + 1) : null
  const [file, published] = await Promise.all([
    db.getLibraryFile(found.item.id, path),
    folder && inFolder !== LIBRARY_NODE_ICON_PATH
      ? db.getLibraryVersionFile(found.item.id, folder, inFolder!)
      : Promise.resolve(null),
  ])
  if (file) {
    c.header('ETag', etag(file.hash))
    return c.json({ ...libraryFileRecord(file), source: file.source, readOnly: false })
  }
  if (!published) return c.json({ error: 'File not found' }, 404)
  return c.json({
    path,
    hash: published.hash,
    size: published.size,
    updatedAt: published.publishedAt,
    source: published.source,
    readOnly: true,
  })
})

/**
 * Create or replace one working-copy file, with the `If-Match` /
 * `If-None-Match` contract of a workflow's project files. A node's
 * published version folder is read-only, and its working copy holds one
 * unpublished folder at a time.
 */
libraryFiles.put('/items/:id/files/:path{.+}', zValidator('json', putFileSchema), async (c) => {
  const db = c.get('db')
  const found = c.get('libraryItem')!
  const { item } = found
  const path = c.req.param('path')
  const pathError = libraryFilePathError(item.kind, path)
  if (pathError) return c.json({ error: `Invalid file path "${path}": ${pathError}` }, 422)
  const { source } = c.req.valid('json')
  const expected = requestedHash(c.req.header('If-Match'))
  const mustCreate = c.req.header('If-None-Match') !== undefined
  if (mustCreate && expected !== null) {
    return c.json({ error: 'Send either If-Match or If-None-Match, not both' }, 400)
  }
  const size = projectFileBytes(source)
  if (size > MAX_PROJECT_FILE_BYTES) {
    return c.json({ error: `File exceeds ${MAX_PROJECT_FILE_BYTES} bytes` }, 422)
  }
  if (item.kind === 'node' && path === LIBRARY_NODE_ICON_PATH) {
    const iconError = libraryIconError(source)
    if (iconError) return c.json({ error: iconError }, 422)
  }
  if (item.kind === 'module' && path === PACKAGE_MANIFEST_PATH) {
    const errors = [...validatePackageManifest(source), ...packageManifestWriteErrors(source)]
    if (errors.length > 0) return c.json({ error: 'Invalid package.json', details: errors }, 422)
  }

  const code = isProjectCodePath(path)
  const folder = item.kind === 'node' ? nodeVersionFolder(path) : null
  const [existing, published, previous] = await Promise.all([
    db.listLibraryFileSummaries(item.id),
    folder ? db.libraryVersionExists(item.id, folder) : Promise.resolve(false),
    code ? db.getLibraryFile(item.id, path) : Promise.resolve(null),
  ])
  if (folder && published) {
    return c.json({ error: readOnlyFolder(folder) }, 409)
  }
  if (folder) {
    const others = draftFolders(existing.map((f) => f.path)).filter((f) => f !== folder)
    if (others.length > 0) {
      return c.json(
        { error: `Only one unpublished version at a time: ${others.join(', ')} is open` },
        422,
      )
    }
  }
  const current = existing.find((f) => f.path === path) ?? null
  const collision = findProjectPathCollision(
    path,
    existing.map((f) => f.path),
  )
  if (collision) return c.json({ error: `"${path}" would overwrite "${collision}"` }, 422)
  const overCap = capError(existing, path, size)
  if (overCap) return c.json({ error: overCap }, 422)

  // The checks above answer fast and say why; the write carries its own
  // copy of the ones another writer could break between here and there.
  const mode = mustCreate ? 'create' : expected === null ? 'put' : { replace: expected }
  const imports = code ? importChange(item, { path, source }, previous, mode) : null
  const saved = await db.writeLibraryFile({
    file: { id: nanoid(), itemId: item.id, path, source, hash: contentHash(source), size },
    mode,
    limits: { maxFiles: MAX_PROJECT_FILES, maxTotalBytes: MAX_PROJECT_TOTAL_BYTES },
    ...(folder && { versionFolder: folder }),
    ...(imports && { imports }),
  })
  if (!saved) {
    // Refused in the write itself: read once what stands in its way now.
    const [files, nowPublished] = await Promise.all([
      db.listLibraryFileSummaries(item.id),
      folder ? db.libraryVersionExists(item.id, folder) : Promise.resolve(false),
    ])
    if (folder && nowPublished) return c.json({ error: readOnlyFolder(folder) }, 409)
    const latest = files.find((f) => f.path === path) ?? null
    const unmet = mustCreate
      ? latest !== null
      : expected !== null && (latest === null || (expected !== '*' && latest.hash !== expected))
    const overCapNow = unmet ? null : capError(files, path, size)
    if (overCapNow) return c.json({ error: overCapNow }, 422)
    const error = mustCreate
      ? 'File already exists'
      : latest
        ? 'File changed since it was read'
        : 'File does not exist'
    return c.json({ error, currentHash: latest?.hash ?? null }, 409)
  }
  c.header('ETag', etag(saved.hash))
  return c.json(libraryFileRecord(saved), current ? 200 : 201)
})

/** The item's file-count or total-size cap this write would break, counting the file itself once. */
function capError(
  files: readonly { path: string; size: number }[],
  path: string,
  size: number,
): string | null {
  const others = files.filter((f) => f.path !== path)
  // The count stops a new file only: a stored one is replaced where it is.
  if (others.length === files.length && files.length >= MAX_PROJECT_FILES) {
    return `Maximum ${MAX_PROJECT_FILES} files`
  }
  const total = others.reduce((sum, f) => sum + f.size, 0) + size
  if (total > MAX_PROJECT_TOTAL_BYTES) return `Files would exceed ${MAX_PROJECT_TOTAL_BYTES} bytes`
  return null
}

/**
 * What the write changes in what the item imports, or null when nothing:
 * only a write that changed what the file imports touches the usage rows.
 */
function importChange(
  item: { kind: LibraryKind; slug: string },
  file: { path: string; source: string },
  previous: { source: string; hash: string } | null,
  mode: LibraryFileWrite['mode'],
): LibraryImportChange | null {
  const next = codeImports([file], item)
  const before = previous ? codeImports([{ path: file.path, source: previous.source }], item) : []
  // A create lands only where no file is, so nothing was imported before it.
  if (mode === 'create') {
    return next.length > 0 ? { ...LIBRARY_IMPORT_CONVENTION, added: next, removed: [] } : null
  }
  // Only a write pinned to the content read can take that content's imports
  // as what it replaces; any other may land on a file someone changed since,
  // so its rows are judged in the write's unit, on what is stored then.
  const pinned = typeof mode === 'object' && mode.replace === previous?.hash
  if (!pinned) return { ...LIBRARY_IMPORT_CONVENTION, added: next, removed: null }
  const added = next.filter((slug) => !before.includes(slug))
  const removed = before.filter((slug) => !next.includes(slug))
  if (added.length === 0 && removed.length === 0) return null
  return { ...LIBRARY_IMPORT_CONVENTION, added, removed }
}

libraryFiles.delete('/items/:id/files/:path{.+}', async (c) => {
  const db = c.get('db')
  const found = c.get('libraryItem')!
  const path = c.req.param('path')
  const expected = requestedHash(c.req.header('If-Match'))
  // A code file's usage rows go in the same unit, judged on what the delete left.
  const removed = await db.deleteLibraryFile({
    itemId: found.item.id,
    path,
    ...(expected !== null && expected !== '*' && { expectedHash: expected }),
    ...(isProjectCodePath(path) && { imports: LIBRARY_IMPORT_CONVENTION }),
  })
  if (removed) return c.body(null, 204)
  const folder = found.item.kind === 'node' ? nodeVersionFolder(path) : null
  const [current, published] = await Promise.all([
    db.getLibraryFile(found.item.id, path),
    folder ? db.libraryVersionExists(found.item.id, folder) : Promise.resolve(false),
  ])
  if (current) {
    return c.json({ error: 'File changed since it was read', currentHash: current.hash }, 409)
  }
  if (folder && published) return c.json({ error: readOnlyFolder(folder) }, 409)
  return c.json({ error: 'File not found' }, 404)
})
