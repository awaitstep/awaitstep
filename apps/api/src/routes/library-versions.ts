import { Hono } from 'hono'
import { nanoid } from 'nanoid'
import { contentHash } from '@awaitstep/codegen'
import {
  LIBRARY_NODE_ICON_PATH,
  LIBRARY_NODE_MANIFEST,
  MAX_LIBRARY_VERSIONS,
  PACKAGE_MANIFEST_PATH,
  isLibraryVersion,
  nextPatchVersion,
  projectFileBytes,
  withManifestFields,
} from '@awaitstep/ir'
import type {
  DatabaseAdapter,
  LibraryFile,
  LibraryItemAccess,
  LibraryVersionFile,
  UpsertLibraryFileData,
} from '@awaitstep/db'
import {
  checkLibraryItem,
  codeImports,
  type LibraryCheck,
  type LibrarySourceFile,
} from '../lib/library-check.js'
import { LIBRARY_IMPORT_CONVENTION, usagePlace } from '../lib/library-records.js'
import type { AppEnv } from '../types.js'

export const libraryVersions = new Hono<AppEnv>()

/**
 * `source` with its top-level `version` set, written as it was (indented or
 * compact). Null when it is not a JSON object or would pass the file cap.
 */
function withVersion(source: string, version: string): string | null {
  return withManifestFields(source, { version })
}

function versionFile(file: LibrarySourceFile): LibraryVersionFile {
  return {
    path: file.path,
    source: file.source,
    hash: contentHash(file.source),
    size: projectFileBytes(file.source),
  }
}

function fileRow(itemId: string, path: string, source: string): UpsertLibraryFileData {
  return {
    id: nanoid(),
    itemId,
    path,
    source,
    hash: contentHash(source),
    size: projectFileBytes(source),
  }
}

/** The working copy and the check against it: what `check` answers and `publish` acts on. */
async function runCheck(
  db: DatabaseAdapter,
  found: LibraryItemAccess,
): Promise<{ files: LibraryFile[]; check: LibraryCheck }> {
  const files = await db.listLibraryFiles(found.item.id)
  const slugs = codeImports(files, found.item)
  const resolved = await db.resolveLibraryModules(
    {
      projectId: found.item.projectId,
      workspaceId: found.item.workspaceId,
      consumerItemId: found.item.id,
    },
    slugs,
  )
  return { files, check: checkLibraryItem(found.item, files, found.latestVersion, resolved) }
}

/** What a publish would do now: the version it would create and every problem in the way. */
libraryVersions.post('/items/:id/check', async (c) => {
  const found = c.get('libraryItem')!
  const { check } = await runCheck(c.get('db'), found)
  return c.json({
    version: check.version.ok ? check.version.version : null,
    bumpedFrom: check.version.ok ? (check.version.bumpedFrom ?? null) : null,
    problems: check.problems,
  })
})

/**
 * Publish: snapshot the working copy as a new immutable version. A module
 * publishes its package.json version (the next patch when it repeats the
 * latest, written back); a node its one unpublished version folder, which
 * leaves the working copy and becomes read-only. Every consumer's next
 * deploy takes it; at most three versions are kept.
 */
libraryVersions.post('/items/:id/versions', async (c) => {
  const db = c.get('db')
  const found = c.get('libraryItem')!
  const { item } = found
  // The version rule is judged against the latest the item lookup read, and
  // the publish lands only while that is still the latest (`expectedSeq`).
  const { files, check } = await runCheck(db, found)
  if (!check.version.ok && check.version.code === 'lower') {
    return c.json({ error: check.version.message }, 400)
  }
  if (!check.version.ok || check.problems.length > 0) {
    return c.json({ error: 'Fix these problems before publishing', details: check.problems }, 422)
  }
  const { version, bumpedFrom } = check.version

  let snapshot = check.snapshot
  let rewrite: { file: UpsertLibraryFileData; expectedHash: string } | null = null
  if (item.kind === 'module' && bumpedFrom) {
    const manifest = files.find((f) => f.path === PACKAGE_MANIFEST_PATH)!
    const bumped = withVersion(manifest.source, version)
    if (bumped === null) {
      return c.json(
        { error: `package.json can’t take version ${version}: it would be too large` },
        422,
      )
    }
    rewrite = { file: fileRow(item.id, PACKAGE_MANIFEST_PATH, bumped), expectedHash: manifest.hash }
    snapshot = snapshot.map((f) =>
      f.path === PACKAGE_MANIFEST_PATH ? { path: f.path, source: bumped } : f,
    )
  }
  const removePaths =
    item.kind === 'node'
      ? files.filter((f) => f.path.startsWith(`${version}/`)).map((f) => f.path)
      : []
  const outcome = await db.publishLibraryVersion(
    {
      id: nanoid(),
      item: usagePlace(item),
      version,
      expectedSeq: found.latestSeq,
      files: snapshot.map(versionFile),
      imports: check.imports,
      publishedBy: c.get('userId'),
      removePaths,
      rewrite,
      convention: LIBRARY_IMPORT_CONVENTION,
    },
    MAX_LIBRARY_VERSIONS,
  )
  if (!outcome.ok) {
    return c.json(
      {
        error:
          outcome.reason === 'changed'
            ? 'package.json changed while publishing. Try again'
            : `Version ${version} was published by someone else just now`,
      },
      409,
    )
  }
  return c.json(
    {
      version: outcome.version.version,
      seq: outcome.version.seq,
      publishedAt: outcome.version.publishedAt,
      bumpedFrom: bumpedFrom ?? null,
      pruned: outcome.pruned,
    },
    201,
  )
})

/** The kept versions, newest first (at most three). */
libraryVersions.get('/items/:id/versions', async (c) => {
  const found = c.get('libraryItem')!
  return c.json({ versions: await c.get('db').listLibraryVersions(found.item.id) })
})

libraryVersions.get('/items/:id/versions/:version', async (c) => {
  const found = c.get('libraryItem')!
  const version = c.req.param('version')
  if (!isLibraryVersion(version)) return c.json({ error: 'Version not found' }, 404)
  const detail = await c.get('db').getLibraryVersion(found.item.id, version)
  if (!detail) return c.json({ error: 'Version not found' }, 404)
  return c.json(detail)
})

/**
 * Copies a version's code into the working copy as the next patch after
 * the latest: for a module its whole working copy, for a node a new
 * unpublished folder (any open one is replaced). "New version" is a
 * restore of the latest.
 */
libraryVersions.post('/items/:id/versions/:version/restore', async (c) => {
  const db = c.get('db')
  const found = c.get('libraryItem')!
  const { item } = found
  const from = c.req.param('version')
  if (!isLibraryVersion(from)) return c.json({ error: 'Version not found' }, 404)
  const detail = await db.getLibraryVersion(item.id, from)
  if (!detail || !found.latestVersion) return c.json({ error: 'Version not found' }, 404)
  const next = nextPatchVersion(found.latestVersion)

  // The restored files become the whole working copy: a module's is
  // replaced, and a node keeps nothing but its icon beside the new folder.
  // What is there to replace is decided when the restore is written.
  let files: UpsertLibraryFileData[]
  let icon: UpsertLibraryFileData[] = []
  if (item.kind === 'module') {
    files = detail.files.map((f) =>
      fileRow(
        item.id,
        f.path,
        f.path === PACKAGE_MANIFEST_PATH ? (withVersion(f.source, next) ?? f.source) : f.source,
      ),
    )
  } else {
    // The version's icon comes back only when the working copy has none.
    icon = detail.files
      .filter((f) => f.path === LIBRARY_NODE_ICON_PATH)
      .map((f) => fileRow(item.id, f.path, f.source))
    files = detail.files
      .filter((f) => f.path !== LIBRARY_NODE_ICON_PATH)
      .map((f) =>
        fileRow(
          item.id,
          `${next}/${f.path}`,
          f.path === LIBRARY_NODE_MANIFEST ? (withVersion(f.source, next) ?? f.source) : f.source,
        ),
      )
  }
  const restored = await db.restoreLibraryVersion({
    item: usagePlace(item),
    // Judged against the latest the item lookup read: a publish since then moved `next`.
    expectedSeq: found.latestSeq,
    ...(item.kind === 'node' && { keepPath: LIBRARY_NODE_ICON_PATH, filesIfAbsent: icon }),
    files,
    imports: codeImports([...files, ...icon], item),
    convention: LIBRARY_IMPORT_CONVENTION,
  })
  if (!restored) {
    return c.json({ error: 'A version was published just now. Try again' }, 409)
  }
  return c.json({ restoredFrom: from, version: next })
})
