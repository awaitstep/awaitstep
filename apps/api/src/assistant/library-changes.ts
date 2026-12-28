import type { LibraryVersionDetail } from '@awaitstep/db'
import type { libraryFileRecord, libraryItemRecord } from '../lib/library-records.js'
import { apiPath, type CallApi } from '../mcp/tools/tool.js'

type Item = ReturnType<typeof libraryItemRecord>
type File = ReturnType<typeof libraryFileRecord>

interface Asked {
  id: string
  projectId?: string
  workspaceId?: string
}

const get = async <T>(callApi: CallApi, path: string): Promise<T | null> => {
  const res = await callApi(path)
  return res.ok ? ((await res.json()) as T) : null
}

/** The newest published files' hashes, by path inside the version; none before the first. */
async function published(
  callApi: CallApi,
  item: Pick<Item, 'latestVersion'>,
  asked: Asked,
): Promise<Map<string, string>> {
  if (!item.latestVersion) return new Map()
  const ids = { id: asked.id, version: item.latestVersion }
  const path = apiPath('/api/library/items/:id/versions/:version', ids, asked)
  const detail = await get<LibraryVersionDetail>(callApi, path)
  return new Map(detail?.files.map((file) => [file.path, file.hash]))
}

const listed = (callApi: CallApi, asked: Asked) =>
  get<{ files: File[] }>(
    callApi,
    apiPath('/api/library/items/:id/project', { id: asked.id }, asked),
  ).then((project) => project?.files ?? [])

/** A node's version sits in a folder of its own, by its number. */
const inside = (item: Pick<Item, 'kind'>, path: string) =>
  item.kind === 'node' ? path.slice(path.indexOf('/') + 1) : path

/** The files that publishing `version` would change, by path, since the newest published one. */
export async function changedFiles(
  callApi: CallApi,
  item: Item,
  version: string,
  asked: Asked,
): Promise<string[]> {
  const [files, before] = await Promise.all([
    listed(callApi, asked),
    published(callApi, item, asked),
  ])
  const now = new Map(
    files
      .filter(({ path }) => item.kind !== 'node' || path.startsWith(`${version}/`))
      .map((file) => [inside(item, file.path), file.hash]),
  )
  return [...new Set([...now.keys(), ...before.keys()])]
    .filter((path) => now.get(path) !== before.get(path))
    .sort()
}

const UNPUBLISHED =
  'This file has changes that aren’t published, and not by you in this chat. Writing over it would lose them, so nothing was written. Tell the person to publish them first, or to make this change themselves.'

/**
 * Why a Library file may not be written over: someone's work in it is in no
 * published version, so nobody could get it back. What this chat wrote
 * itself (`own`, by hash) and an untouched starter file are no such work.
 */
export async function wouldLose(
  callApi: CallApi,
  asked: Asked & { path: string; baseHash?: string },
  own: ReadonlySet<string>,
): Promise<string | null> {
  const { path, baseHash } = asked
  // Without one only a new file is written.
  if (!baseHash || own.has(baseHash)) return null
  const [item, files] = await Promise.all([
    get<Item>(callApi, apiPath('/api/library/items/:id', { id: asked.id }, asked)),
    listed(callApi, asked),
  ])
  const file = files.find((each) => each.path === path)
  // Gone, or changed since it was read: the write itself says so.
  if (!item || file?.hash !== baseHash || file.updatedAt === item.createdAt) return null
  const before = await published(callApi, item, asked)
  return before.get(inside(item, path)) === baseHash ? null : UNPUBLISHED
}
