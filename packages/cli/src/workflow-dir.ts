import { lstat, mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { dirname, join, relative, sep } from 'node:path'
import {
  LOCAL_GRAPH_FILE,
  LOCAL_LAYOUT_FILE,
  LOCAL_STATE_FILE,
  LIBRARY_BUNDLE_DIR,
  contentHash,
  isLibraryBundlePath,
  isLocalNodePath,
  joinLocalGraph,
  projectFilePathError,
  splitLocalGraph,
  localNodePath,
  stepSourcePath,
  nameStepFiles,
  type LocalFiles,
  type LocalGraphFile,
  type LocalNode,
  type LocalLayout,
  type LocalState,
} from '@awaitstep/ir'

/** The three files a workflow folder keeps for itself; a project file can't take their names. */
export const OWN_FILES: readonly string[] = [LOCAL_GRAPH_FILE, LOCAL_LAYOUT_FILE, LOCAL_STATE_FILE]

/**
 * What `state.json` holds beside the document's own counters: which workflow
 * the folder is, the graph hash it was pulled at (a push is refused when the
 * instance has moved on from it), each local file's hash at that moment, which
 * is what `status` compares with and needs no instance for, and the instance's
 * own hash of each project file, which a push hands back so a file changed
 * there meanwhile is not overwritten.
 */
export interface WorkflowDirState extends LocalState {
  workflowId: string
  graphHash: string
  files: Record<string, string>
  project: Record<string, string>
  /** Project files a push wrote that no version holds yet: the next push commits them. */
  uncommitted?: boolean
  /** The project the workflow is in; absent in a folder pulled before it was kept. */
  projectId?: string
}

export type WorkflowDirBase = Pick<
  WorkflowDirState,
  'workflowId' | 'graphHash' | 'files' | 'project' | 'uncommitted' | 'projectId'
>

/** Where each step's code is kept; the one folder whose files are not project files. */
const STEP_DIR = 'steps/'

/**
 * Why a file can't be kept in a workflow's folder, or null when it can: a
 * step's code, or a path the instance itself would store as a project file.
 * So nothing an instance sends lands in a `.git` or other hidden folder, and
 * a file the instance would refuse (`.DS_Store`, a lockfile) is never sent.
 */
export function unkeepable(path: string): string | null {
  if (OWN_FILES.includes(path) || isLocalNodePath(path)) return null
  if (path.split('/').some((part) => part.startsWith('.'))) return 'is a hidden file'
  return projectFilePathError(path, path.startsWith(STEP_DIR) ? { stored: true } : undefined)
}

/** A link met where a file or folder was expected. Links are never followed. */
export class LinkError extends Error {
  constructor(path: string) {
    super(
      `${path} is a symbolic link, and the CLI doesn’t follow those. Put the file itself there.`,
    )
  }
}

/** A path the files themselves named, as segments, or null when it would leave the folder. */
function segments(path: string): string[] | null {
  if (path === '' || path.startsWith('/') || path.includes('\\') || path.includes('\0')) return null
  const parts = path.split('/')
  return parts.some((part) => part === '' || part === '.' || part === '..') ? null : parts
}

/**
 * Refuses a link at `from` or anywhere between it and `to`: a linked file
 * would be read from outside the repository, a linked folder written or
 * emptied there. What does not exist yet is no link.
 */
export async function refuseLinks(from: string, to: string): Promise<void> {
  let current = from
  for (const part of ['', ...relative(from, to).split(sep).filter(Boolean)]) {
    current = part === '' ? current : join(current, part)
    const stat = await lstat(current).catch(() => null)
    if (!stat) return
    if (stat.isSymbolicLink()) throw new LinkError(current)
  }
}

/** Where a named file is inside the folder, after refusing links on the way. */
async function target(dir: string, path: string): Promise<string> {
  const parts = segments(path)
  if (!parts) throw new Error(`The workflow names a file outside its folder: ${path}`)
  const full = join(dir, ...parts)
  await refuseLinks(dir, full)
  return full
}

/** Where a file or folder the instance named is inside `dir`; a path that would leave it is refused, links too. */
export const fileIn = target

const json = (value: unknown) => JSON.stringify(value, null, 2) + '\n'

/**
 * The folder's graph and layout files and its sources, as text by path. With
 * `schema`, the graph file names it first, as `$schema`: where an editor finds
 * the schema it checks the file with. It is no part of the workflow.
 */
export function folderTexts(
  pulled: LocalFiles,
  schema?: string,
  kept: LocalNames = {},
  present: readonly string[] = [],
): Record<string, string> {
  const files = nameStepFiles(pulled, kept.code)
  // A project file that sits where a node's file would go keeps its place: the nodes then stay
  // in the graph file.
  const { graph, nodes } = splitLocalGraph(
    files.graph,
    Object.keys(files.sources).some(isLocalNodePath),
    kept.nodes,
    present,
  )
  const nodeSchema = schema && nodeSchemaFrom(schema)
  return {
    ...files.sources,
    ...Object.fromEntries(
      Object.entries(nodes).map(([path, node]) => [
        path,
        json(nodeSchema ? { $schema: nodeSchema, ...node } : node),
      ]),
    ),
    [LOCAL_GRAPH_FILE]: json(schema ? { $schema: schema, ...graph } : graph),
    [LOCAL_LAYOUT_FILE]: json(files.layout),
  }
}

/** The schema file editors check a node's own file with; it sits beside the graph file's. */
export const NODE_SCHEMA_FILE = 'node.json'

/** The files a folder's nodes already have, by node id: a pull keeps them. */
export interface LocalNames {
  nodes?: Record<string, string>
  code?: Record<string, string>
}

/** The names in the folder as it is; none for a folder that is new or can't be read. */
export async function namesIn(dir: string): Promise<LocalNames> {
  const folder = await readWorkflowDir(dir).catch((error: unknown) => {
    if (error instanceof LinkError) throw error
    return null
  })
  if (!folder) return {}
  // A file still named by its node's id is one an earlier version of the CLI named: it is
  // named afresh, after the node.
  return {
    nodes: Object.fromEntries(
      Object.entries(folder.files.nodePaths ?? {}).filter(
        ([id, path]) => path !== localNodePath(id),
      ),
    ),
    code: Object.fromEntries(
      folder.files.graph.nodes.flatMap((node) =>
        typeof node.code === 'string' && node.code !== stepSourcePath(node.id)
          ? [[node.id, node.code]]
          : [],
      ),
    ),
  }
}

/** The node schema as a node's file names it, given what the graph file names: one folder deeper. */
function nodeSchemaFrom(schema: string): string {
  const folder = schema.includes('/') ? schema.slice(0, schema.lastIndexOf('/') + 1) : ''
  return `../${folder}${NODE_SCHEMA_FILE}`
}

/**
 * Whether a file in the folder is one of the workflow's own (the graph, the
 * layout, a node's file) and not a project file or a step's code.
 */
export function isOwnFile(path: string, files: LocalFiles): boolean {
  if (OWN_FILES.includes(path)) return true
  return Object.keys(files.nodePaths ?? {}).length > 0 && isLocalNodePath(path)
}

export function hashesOf(texts: Record<string, string>): Record<string, string> {
  return Object.fromEntries(Object.entries(texts).map(([path, text]) => [path, contentHash(text)]))
}

/**
 * Writes a pulled workflow into its folder. Files the last pull wrote and
 * this one no longer has are removed, so the folder is the instance's copy. Hidden
 * files and files the instance would refuse stay where they are.
 */
export async function writeWorkflowDir(
  dir: string,
  files: LocalFiles,
  pulled: {
    workflowId: string
    graphHash: string
    project: Record<string, string>
    uncommitted?: boolean
    projectId?: string
  },
  schema?: string,
): Promise<void> {
  // A file in nodes/ the graph doesn't list is a person's draft: no node takes its name.
  const drafts = await walk(dir).then(
    (found) => found.unlisted,
    (error: unknown) => {
      if (error instanceof LinkError) throw error
      return []
    },
  )
  const texts = folderTexts(files, schema, await namesIn(dir), drafts)
  const targets = new Map<string, string>()
  for (const path of Object.keys(texts)) {
    const problem = unkeepable(path)
    if (problem)
      throw new Error(`The CLI won’t write one of the workflow’s files: ${path} ${problem}`)
    targets.set(path, await target(dir, path))
  }
  // The folder becomes the instance's copy: a file it no longer has goes, whoever wrote it.
  // (A pull only gets here with no edits in the folder, or forced.)
  const present = await sourceFiles(dir).catch((error: unknown) => {
    if (error instanceof LinkError) throw error
    return []
  })
  for (const path of present) {
    if (!Object.hasOwn(texts, path)) await rm(await target(dir, path), { force: true })
  }
  for (const [path, text] of Object.entries(texts)) {
    const file = targets.get(path)!
    await mkdir(dirname(file), { recursive: true })
    await writeFile(file, text)
  }
  await writeState(dir, { ...files.state, ...pulled, files: hashesOf(texts) })
}

/** Only `state.json`: what a push leaves, so an edit made while it ran is still an edit. */
export async function writeState(dir: string, state: WorkflowDirState): Promise<void> {
  await writeFile(await target(dir, LOCAL_STATE_FILE), json(state))
}

export type StateRead =
  | { kind: 'ok'; state: WorkflowDirState }
  /** No `state.json`; `hasFiles` when the folder holds something all the same. */
  | { kind: 'missing'; hasFiles: boolean }
  /** A `state.json` that is not what a pull wrote (a merge conflict left in it, a lost field). */
  | { kind: 'unreadable' }

const isHashes = (value: unknown): value is Record<string, string> =>
  typeof value === 'object' &&
  value !== null &&
  !Array.isArray(value) &&
  Object.values(value).every((hash) => typeof hash === 'string')

export async function readState(dir: string): Promise<StateRead> {
  await refuseLinks(dir, join(dir, LOCAL_STATE_FILE))
  const text = await readFile(join(dir, LOCAL_STATE_FILE), 'utf8').catch(() => null)
  if (text === null) {
    const entries = await sourceFiles(dir).catch((error: unknown) => {
      if (error instanceof LinkError) throw error
      return []
    })
    return { kind: 'missing', hasFiles: entries.length > 0 }
  }
  try {
    const state = JSON.parse(text) as Partial<WorkflowDirState> | null
    if (
      state &&
      typeof state.workflowId === 'string' &&
      typeof state.graphHash === 'string' &&
      isHashes(state.files) &&
      isHashes(state.project)
    ) {
      return { kind: 'ok', state: state as WorkflowDirState }
    }
  } catch {
    // Falls through: not a state file.
  }
  return { kind: 'unreadable' }
}

/** Why a folder without a usable `state.json` can't be worked with, and the way on. */
export const stateProblem = (dir: string) =>
  `${join(dir, LOCAL_STATE_FILE)} is missing or damaged, so the CLI can’t tell what changed here. Restore it from git, or run \`awaitstep pull --force\` to take the instance’s copy.`

async function okState(dir: string): Promise<WorkflowDirState> {
  const read = await readState(dir)
  if (read.kind !== 'ok') throw new Error(stateProblem(dir))
  return read.state
}

/** A workflow folder as read from disk, with the text of every file in it. */
export interface WorkflowDir {
  files: LocalFiles
  base: WorkflowDirBase
  /** Every file but `state.json`, as it was read: what a push sends and then records. */
  texts: Record<string, string>
  /** Files in `nodes/` that the graph file doesn't list: left alone, no part of the workflow. */
  unlisted: string[]
}

/**
 * Reads a workflow folder back: the graph, the layout, the code of each step
 * and every other file in it. A file the graph names and the folder lacks is
 * left out of `sources`: building the document says which node wanted it.
 */
export async function readWorkflowDir(dir: string): Promise<WorkflowDir> {
  const state = await okState(dir)
  const texts: Record<string, string> = {}
  const { kept, unlisted } = await walk(dir)
  for (const path of kept) {
    texts[path] = await readFile(await target(dir, path), 'utf8')
  }
  // `$schema` is for the editor; it never reaches the workflow.
  const { $schema: _schema, ...graphFile } = parsed<LocalGraphFile & { $schema?: unknown }>(
    dir,
    LOCAL_GRAPH_FILE,
    texts,
  )
  const layout = parsed<LocalLayout>(dir, LOCAL_LAYOUT_FILE, texts)
  const isNode = (entry: unknown) =>
    typeof entry === 'string' ||
    (typeof entry === 'object' && entry !== null && !Array.isArray(entry))
  if (!Array.isArray(graphFile.nodes) || !graphFile.nodes.every(isNode)) {
    throw new Error(`${join(dir, LOCAL_GRAPH_FILE)} isn’t a valid workflow file`)
  }
  const joined = joinLocalGraph(graphFile, (path) => {
    if (!Object.hasOwn(texts, path)) return undefined
    const read = parsed<(LocalNode & { $schema?: unknown }) | null>(dir, path, texts)
    if (typeof read !== 'object' || read === null || typeof read.id !== 'string') {
      throw new Error(`${join(dir, path)} needs an “id”`)
    }
    const { $schema: _nodeSchema, ...node } = read
    return node
  })
  if (!joined.ok) throw new Error(joined.errors.map((error) => error.message).join('. '))
  const { graph, nodePaths } = joined.value
  const withNodes = { graph, nodePaths } as LocalFiles
  const sources = Object.fromEntries(
    Object.entries(texts).filter(([path]) => !isOwnFile(path, withNodes)),
  )
  const { workflowId, graphHash, files, project, uncommitted, projectId, ...counters } = state
  return {
    files: { graph, nodePaths, layout, state: counters, sources },
    base: {
      workflowId,
      graphHash,
      files,
      project,
      ...(uncommitted && { uncommitted }),
      ...(typeof projectId === 'string' && { projectId }),
    },
    texts,
    unlisted,
  }
}

function parsed<T>(dir: string, file: string, texts: Record<string, string>): T {
  const text = texts[file]
  if (text === undefined) throw new Error(`${join(dir, file)} is missing`)
  try {
    return JSON.parse(text) as T
  } catch {
    throw new Error(`${join(dir, file)} isn’t valid JSON`)
  }
}

/** What changed in a workflow folder since it was pulled, by path. */
export interface WorkflowDirChanges {
  changed: string[]
  added: string[]
  removed: string[]
  /** Files in the folder that are never sent, because the instance can't keep them. */
  ignored?: string[]
  /** Files in `nodes/` that the graph file doesn't list: left alone, never sent. */
  unlisted?: string[]
  /**
   * Files under `modules/` that the last pull or fetch didn't write as they
   * are: a person's own, or a Library copy they changed. Never sent either.
   */
  copies?: string[]
}

export const anyChange = (changes: WorkflowDirChanges) =>
  changes.changed.length + changes.added.length + changes.removed.length > 0

/** Compares a folder with the hashes its last pull left. Reads disk only. */
export async function workflowDirChanges(dir: string): Promise<WorkflowDirChanges> {
  const state = await okState(dir)
  const { kept, ignored, unlisted } = await walk(dir)
  const present = new Set(kept)
  const copies = await ownLibraryFiles(dir)
  const changes: WorkflowDirChanges = {
    changed: [],
    added: [],
    removed: [],
    ignored,
    ...(unlisted.length > 0 && { unlisted }),
    ...(copies.length > 0 && { copies }),
  }
  for (const [path, hash] of Object.entries(state.files)) {
    if (!present.has(path)) changes.removed.push(path)
    else if (contentHash(await readFile(await target(dir, path), 'utf8')) !== hash) {
      changes.changed.push(path)
    }
  }
  for (const path of present) {
    if (!Object.hasOwn(state.files, path)) changes.added.push(path)
  }
  return changes
}

/** Beside the Library's copies: what a pull or fetch wrote there, by path, so a file of a person's own is told apart. */
export const LIBRARY_COPIES_FILE = `${LIBRARY_BUNDLE_DIR}/.copies.json`

/** Records the Library copies just written into the folder's `modules/`. */
export async function recordLibraryCopies(
  dir: string,
  texts: Record<string, string>,
): Promise<void> {
  const file = await target(dir, LIBRARY_COPIES_FILE)
  await mkdir(dirname(file), { recursive: true })
  await writeFile(file, json(hashesOf(texts)))
}

/**
 * The files under `modules/` that are not the copies the last pull or fetch
 * wrote: added by a person, or a copy changed since. Sorted, with `/`.
 */
export async function ownLibraryFiles(dir: string): Promise<string[]> {
  const folder = await target(dir, LIBRARY_BUNDLE_DIR)
  const entries = await readdir(folder, { recursive: true, withFileTypes: true }).catch(() => [])
  const written = await readFile(await target(dir, LIBRARY_COPIES_FILE), 'utf8')
    .then((text) => JSON.parse(text) as unknown)
    .catch(() => null)
  const copies = isHashes(written) ? written : {}
  const own: string[] = []
  for (const entry of entries) {
    const full = join(entry.parentPath, entry.name)
    if (entry.isSymbolicLink()) throw new LinkError(full)
    if (!entry.isFile()) continue
    const path = full
      .slice(dir.length + 1)
      .split(sep)
      .join('/')
    // Hidden files are a system's own (a file manager's folder settings), never a person's work.
    if (path.split('/').some((part) => part.startsWith('.'))) continue
    const hash = Object.hasOwn(copies, path) ? copies[path] : undefined
    if (hash === undefined || contentHash(await readFile(full, 'utf8')) !== hash) own.push(path)
  }
  return own.sort()
}

/**
 * Every file under the folder but `state.json`, with `/` between segments. A
 * link is refused. A file that can't be kept here (`.DS_Store`, a lockfile) is
 * left alone: never read, sent or removed.
 */
async function sourceFiles(dir: string): Promise<string[]> {
  return (await walk(dir)).kept
}

/**
 * `kept` as `sourceFiles` gives them; `ignored` are the files left alone that a
 * person may think were sent (an image, a lockfile). Hidden files and
 * `node_modules` are in neither.
 */
async function walk(
  dir: string,
): Promise<{ kept: string[]; ignored: string[]; unlisted: string[] }> {
  await refuseLinks(dir, dir)
  const entries = await readdir(dir, { recursive: true, withFileTypes: true })
  const paths: string[] = []
  const ignored: string[] = []
  for (const entry of entries) {
    const full = join(entry.parentPath, entry.name)
    const path = full
      .slice(dir.length + 1)
      .split(sep)
      .join('/')
    // Nothing under a hidden folder or `node_modules` is the workflow's, links included.
    const parts = path.split('/')
    if (parts.some((part) => part.startsWith('.')) || parts.includes('node_modules')) continue
    // The Library's modules are the instance's copies, brought by a pull: never the workflow's own.
    if (isLibraryBundlePath(path)) continue
    if (entry.isSymbolicLink()) throw new LinkError(full)
    if (!entry.isFile()) continue
    if (path === LOCAL_STATE_FILE) continue
    if (!unkeepable(path)) paths.push(path)
    else ignored.push(path)
  }
  const unlisted = new Set(await unlistedNodeFiles(dir, paths))
  return {
    kept: paths.filter((path) => !unlisted.has(path)).sort(),
    ignored: ignored.sort(),
    unlisted: [...unlisted].sort(),
  }
}

/**
 * The files in the nodes folder that are nobody's yet: the graph file doesn't
 * list them, the last pull didn't write them and the instance holds no project
 * file there. They are left alone (never read as the workflow's, sent,
 * recorded or removed) until the graph file lists them.
 */
async function unlistedNodeFiles(dir: string, paths: readonly string[]): Promise<string[]> {
  const candidates = paths.filter(isLocalNodePath)
  if (candidates.length === 0) return []
  const json = async (file: string): Promise<unknown> =>
    readFile(join(dir, file), 'utf8')
      .then((text) => JSON.parse(text) as unknown)
      .catch(() => null)
  const graph = (await json(LOCAL_GRAPH_FILE)) as { nodes?: unknown } | null
  // A graph file that can't be read lists nothing anyone can tell: every file stays the workflow's.
  if (!graph || !Array.isArray(graph.nodes)) return []
  const listed = new Set(graph.nodes.filter((entry) => typeof entry === 'string'))
  const state = (await json(LOCAL_STATE_FILE)) as Partial<WorkflowDirState> | null
  const known = (record: unknown, path: string) => isHashes(record) && Object.hasOwn(record, path)
  return candidates.filter(
    (path) => !listed.has(path) && !known(state?.files, path) && !known(state?.project, path),
  )
}
