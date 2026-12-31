import { mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { dirname, join, sep } from 'node:path'
import {
  LOCAL_GRAPH_FILE,
  LOCAL_LAYOUT_FILE,
  LOCAL_STATE_FILE,
  contentHash,
  type LocalFiles,
  type LocalGraph,
  type LocalLayout,
  type LocalState,
} from '@awaitstep/ir'

/**
 * What `state.json` holds beside the document's own counters: which workflow
 * the folder is, the graph hash it was pulled at (a push is refused when the
 * instance has moved on from it), and each file's hash at that moment, which
 * is what `status` compares with and needs no instance for.
 */
export interface WorkflowDirState extends LocalState {
  workflowId: string
  graphHash: string
  files: Record<string, string>
}

/** A workflow folder as read from disk. */
export interface WorkflowDir {
  files: LocalFiles
  base: Pick<WorkflowDirState, 'workflowId' | 'graphHash' | 'files'>
}

/** A path inside a workflow folder that the files themselves named, or null when it would leave it. */
function inside(dir: string, path: string): string | null {
  if (path === '' || path.startsWith('/') || path.includes('\\') || path.includes('\0')) return null
  if (path.split('/').some((part) => part === '' || part === '.' || part === '..')) return null
  return join(dir, ...path.split('/'))
}

const json = (value: unknown) => JSON.stringify(value, null, 2) + '\n'

/** The folder's own three files and its sources, as text by path. */
function textFiles(files: LocalFiles): Record<string, string> {
  return {
    [LOCAL_GRAPH_FILE]: json(files.graph),
    [LOCAL_LAYOUT_FILE]: json(files.layout),
    ...files.sources,
  }
}

function hashes(texts: Record<string, string>): Record<string, string> {
  return Object.fromEntries(Object.entries(texts).map(([path, text]) => [path, contentHash(text)]))
}

/**
 * Writes a pulled workflow into its folder. Files the last pull wrote and
 * this one no longer has are removed; anything else in the folder is left.
 */
export async function writeWorkflowDir(
  dir: string,
  files: LocalFiles,
  pulled: { workflowId: string; graphHash: string },
): Promise<void> {
  const texts = textFiles(files)
  for (const path of Object.keys(texts)) {
    if (!inside(dir, path)) throw new Error(`The workflow names a file outside its folder: ${path}`)
  }
  const before = await readState(dir)
  for (const path of Object.keys(before?.files ?? {})) {
    const target = inside(dir, path)
    if (target && !Object.hasOwn(texts, path)) await rm(target, { force: true })
  }
  for (const [path, text] of Object.entries(texts)) {
    const target = inside(dir, path)!
    await mkdir(dirname(target), { recursive: true })
    await writeFile(target, text)
  }
  const state: WorkflowDirState = { ...files.state, ...pulled, files: hashes(texts) }
  await writeFile(join(dir, LOCAL_STATE_FILE), json(state))
}

async function readState(dir: string): Promise<WorkflowDirState | null> {
  try {
    return JSON.parse(await readFile(join(dir, LOCAL_STATE_FILE), 'utf8')) as WorkflowDirState
  } catch {
    return null
  }
}

/** Reads a workflow folder back: the graph, the layout and every file the graph names. */
export async function readWorkflowDir(dir: string): Promise<WorkflowDir> {
  const state = await readState(dir)
  if (!state) throw new Error(`${join(dir, LOCAL_STATE_FILE)} is missing: pull the workflow first`)
  const graph = await readJson<LocalGraph>(dir, LOCAL_GRAPH_FILE)
  const layout = await readJson<LocalLayout>(dir, LOCAL_LAYOUT_FILE)
  const sources: Record<string, string> = {}
  const named = [
    ...graph.nodes.flatMap((node) => node.code ?? []),
    ...(graph.runtime?.files ?? []).filter((file) => typeof file === 'string'),
  ]
  for (const path of named) {
    const target = inside(dir, path)
    if (!target) throw new Error(`${LOCAL_GRAPH_FILE} names a file outside the folder: ${path}`)
    // A missing file is left out: building the document says which node wanted it.
    const text = await readFile(target, 'utf8').catch(() => null)
    if (text !== null) sources[path] = text
  }
  const { workflowId, graphHash, files, ...counters } = state
  return {
    files: { graph, layout, state: counters, sources },
    base: { workflowId, graphHash, files },
  }
}

async function readJson<T>(dir: string, file: string): Promise<T> {
  const text = await readFile(join(dir, file), 'utf8').catch(() => {
    throw new Error(`${join(dir, file)} is missing`)
  })
  try {
    return JSON.parse(text) as T
  } catch {
    throw new Error(`${join(dir, file)} is not valid JSON`)
  }
}

/** What changed in a workflow folder since it was pulled, by path. */
export interface WorkflowDirChanges {
  changed: string[]
  added: string[]
  removed: string[]
}

/** Compares a folder with the hashes its last pull left. Reads disk only. */
export async function workflowDirChanges(dir: string): Promise<WorkflowDirChanges> {
  const state = await readState(dir)
  if (!state) throw new Error(`${join(dir, LOCAL_STATE_FILE)} is missing: pull the workflow first`)
  const changes: WorkflowDirChanges = { changed: [], added: [], removed: [] }
  for (const [path, hash] of Object.entries(state.files)) {
    const target = inside(dir, path)
    const text = target ? await readFile(target, 'utf8').catch(() => null) : null
    if (text === null) changes.removed.push(path)
    else if (contentHash(text) !== hash) changes.changed.push(path)
  }
  for (const path of await sourceFiles(dir)) {
    if (!Object.hasOwn(state.files, path)) changes.added.push(path)
  }
  return changes
}

/** Every file under the folder but `state.json`, with `/` between segments. */
async function sourceFiles(dir: string): Promise<string[]> {
  const entries = await readdir(dir, { recursive: true, withFileTypes: true })
  return entries
    .filter((entry) => entry.isFile())
    .map((entry) =>
      join(entry.parentPath, entry.name)
        .slice(dir.length + 1)
        .split(sep)
        .join('/'),
    )
    .filter((path) => path !== LOCAL_STATE_FILE)
    .sort()
}
