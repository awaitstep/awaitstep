import { LIBRARY_ITEM_KINDS, MAX_PROJECT_FILE_BYTES } from '@awaitstep/ir'
import { z } from 'zod'
import type { CallToolResult } from '@modelcontextprotocol/server'
import { apiPath, apiResult, defineTool, idInput, jsonResult, placeInput } from './tool.js'

const itemId = idInput('Library item id, from list_library or create_library_item')

const filePath = z
  .string()
  .min(1)
  .max(512)
  .refine((path) => !path.split('/').some((part) => part === '.' || part === '..'), 'Not a path')
  .describe('Path inside the item, e.g. src/index.ts')

// A content hash, never `*` or a list: an If-Match of `*` would match any
// version and turn the write into the blind overwrite the hash is there to stop.
const baseHash = z
  .string()
  .regex(/^[0-9a-f]{16}$/, 'The hash read_library_file gave')
  .describe('The hash read_library_file gave: the write lands only if the file is still that')

/** A file's path as one path segment per folder, each encoded. */
function filePathSegments(path: string): string {
  return path.split('/').map(encodeURIComponent).join('/')
}

/** A delete's answer: the API's 204 has no body to pass on. */
async function deleted(res: Response): Promise<CallToolResult> {
  return res.status === 204 ? jsonResult({ deleted: true }) : apiResult(res)
}

/** `/api/library/items/:id/files/<path>`, with the place. */
function filePathUrl(
  id: string,
  path: string,
  place: { projectId?: string; workspaceId?: string },
) {
  const base = apiPath('/api/library/items/:id/files', { id }, place)
  const [pathname, query] = base.split('?')
  return `${pathname}/${filePathSegments(path)}${query ? `?${query}` : ''}`
}

export const listLibrary = defineTool({
  name: 'list_library',
  description:
    'List the Library at a place: the modules (shared code a workflow imports as #modules/<slug>) and custom nodes a workspace (or project) owns. In a workspace, projectModules are the project’s own modules: its workflows can import them, but a connection made at a workspace can’t open or change them.',
  input: { ...placeInput },
  effect: 'read',
  async run(args, { callApi }) {
    return apiResult(await callApi(apiPath('/api/library/tree', {}, args)))
  },
})

export const getLibraryItem = defineTool({
  name: 'get_library_item',
  description:
    'Read one Library item: its record (slug, import path, latest version, what you may do), its files, and its published versions.',
  input: { id: itemId, ...placeInput },
  effect: 'read',
  async run(args, { callApi }) {
    const ids = { id: args.id }
    const [item, files, versions] = await Promise.all([
      callApi(apiPath('/api/library/items/:id', ids, args)),
      callApi(apiPath('/api/library/items/:id/project', ids, args)),
      callApi(apiPath('/api/library/items/:id/versions', ids, args)),
    ])
    for (const res of [item, files, versions]) if (!res.ok) return apiResult(res)
    return jsonResult({
      item: await item.json(),
      files: ((await files.json()) as { files: unknown }).files,
      versions: await versions.json(),
    })
  },
})

export const readLibraryFile = defineTool({
  name: 'read_library_file',
  description:
    'Read one file of a Library item, with its hash: pass that hash to write_library_file or delete_library_file to change it.',
  input: { id: itemId, path: filePath, ...placeInput },
  effect: 'read',
  async run(args, { callApi }) {
    return apiResult(await callApi(filePathUrl(args.id, args.path, args)))
  },
})

export const checkLibraryItem = defineTool({
  name: 'check_library_item',
  description:
    'Check a Library item’s files the way publishing would, changing nothing: the version it would publish and every problem in the way.',
  input: { id: itemId, ...placeInput },
  effect: 'read',
  async run(args, { callApi }) {
    return apiResult(
      await callApi(apiPath('/api/library/items/:id/check', { id: args.id }, args), {
        method: 'POST',
      }),
    )
  },
})

export const createLibraryItem = defineTool({
  name: 'create_library_item',
  description:
    'Create a Library item with starter files: a module (shared code) or a custom node. It goes in the workspace given, or the project when only a project is given. Then read its files, write your own and publish it.',
  input: {
    ...placeInput,
    kind: z.enum(LIBRARY_ITEM_KINDS),
    name: z.string().trim().min(1).max(100),
    slug: z
      .string()
      .max(64)
      .optional()
      .describe('How code imports it (#modules/<slug>); made from the name when left out'),
    description: z.string().max(500).optional(),
  },
  effect: 'write',
  async run(args, { callApi }) {
    const body = {
      kind: args.kind,
      name: args.name,
      ...(args.slug !== undefined && { slug: args.slug }),
      ...(args.description !== undefined && { description: args.description }),
    }
    return apiResult(
      await callApi(apiPath('/api/library/items', {}, args), { method: 'POST', body }),
    )
  },
})

export const writeLibraryFile = defineTool({
  name: 'write_library_file',
  description:
    'Write one file of a Library item’s working copy. To change a file, pass the hash read_library_file gave; without one, only a new file is written. A 409 means it changed since you read it: read it again. Workflows see the change only once it is published.',
  input: {
    id: itemId,
    path: filePath,
    ...placeInput,
    source: z.string().max(MAX_PROJECT_FILE_BYTES),
    baseHash: baseHash.optional(),
  },
  effect: 'write',
  replaces: true,
  async run(args, { callApi }) {
    // Never a blind overwrite: someone may have changed it in the dashboard.
    const headers: Record<string, string> = args.baseHash
      ? { 'if-match': `"${args.baseHash}"` }
      : { 'if-none-match': '*' }
    return apiResult(
      await callApi(filePathUrl(args.id, args.path, args), {
        method: 'PUT',
        body: { source: args.source },
        headers,
      }),
    )
  },
})

export const publishLibraryItem = defineTool({
  name: 'publish_library_item',
  description:
    'Publish a Library item’s working copy as its next version. Workflows that import it take it on their next deploy. A 422 lists the problems to fix first (check_library_item shows the same without publishing).',
  input: { id: itemId, ...placeInput },
  effect: 'write',
  async run(args, { callApi }) {
    return apiResult(
      await callApi(apiPath('/api/library/items/:id/versions', { id: args.id }, args), {
        method: 'POST',
      }),
    )
  },
})

export const deleteLibraryFile = defineTool({
  name: 'delete_library_file',
  description:
    'Delete one file of a Library item’s working copy. Pass the hash read_library_file gave; a 409 means it changed since.',
  input: { id: itemId, path: filePath, ...placeInput, baseHash },
  effect: 'write',
  replaces: true,
  async run(args, { callApi }) {
    return deleted(
      await callApi(filePathUrl(args.id, args.path, args), {
        method: 'DELETE',
        headers: { 'if-match': `"${args.baseHash}"` },
      }),
    )
  },
})

export const deleteLibraryItem = defineTool({
  name: 'delete_library_item',
  description:
    'Delete a Library item and all its versions. Refused while anything imports or uses it, naming what does.',
  input: { id: itemId, ...placeInput },
  effect: 'write',
  replaces: true,
  async run(args, { callApi }) {
    return deleted(
      await callApi(apiPath('/api/library/items/:id', { id: args.id }, args), {
        method: 'DELETE',
      }),
    )
  },
})
