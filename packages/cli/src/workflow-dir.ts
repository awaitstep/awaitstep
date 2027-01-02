import { lstat, mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { dirname, join, relative, sep } from 'node:path'
import {
  LOCAL_LAYOUT_FILE,
  LOCAL_STATE_FILE,
  LIBRARY_BUNDLE_DIR,
  contentHash,
  migrateArtifact,
  toLocalFiles,
  isLibraryBundlePath,
  projectFilePathError,
  nameStepFiles,
  type ArtifactIR,
  type LocalFiles,
  type LocalGraph,
  type LocalLayout,
  type LocalState,
} from '@awaitstep/ir'
import {
  WORKFLOW_FILE,
  WORKFLOW_MODULE,
  edgeIdsOf,
  readWorkflowFile,
  sameWorkflow,
  workflowFileText,
} from './workflow-file.js'

/** The files a workflow folder keeps for itself; a project file can't take their names. */
export const OWN_FILES: readonly string[] = [WORKFLOW_FILE, LOCAL_LAYOUT_FILE, LOCAL_STATE_FILE]

/**
 * What `state.json` holds beside the document's own counters: which workflow
 * the folder is, the graph hash it was pulled at (a push is refused when the
 * instance has moved on from it), each local file's hash at that moment, which
 * is what `status` compares with and needs no instance for, and the instance's
 * own hash of each project file, which a push hands back so a file changed
 * there meanwhile is not overwritten.
 */
export interface WorkflowDirState extends LocalState {
  /** {@link NOT_CREATED} in a folder started here, until a push makes the workflow. */
  workflowId: string
  /** Empty while the instance holds no version of the workflow. */
  graphHash: string
  files: Record<string, string>
  project: Record<string, string>
  /** Project files a push wrote that no version holds yet: the next push commits them. */
  uncommitted?: boolean
  /** The project the workflow is in; absent in a folder pulled before it was kept. */
  projectId?: string
}

/** The `workflowId` of a folder started locally: the instance has no such workflow yet. */
export const NOT_CREATED = ''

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
  if (OWN_FILES.includes(path)) return null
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
 * The folder's files as text by path: the workflow's own file, the layout
 * and every source. One file holds the workflow: its settings, its nodes and
 * the order they run in.
 */
export function folderTexts(pulled: LocalFiles, kept: LocalNames = {}): Record<string, string> {
  if (Object.hasOwn(pulled.sources, WORKFLOW_FILE)) {
    throw new Error(
      `This workflow has a project file named ${WORKFLOW_FILE}, the name the CLI uses for the workflow itself. Rename that file on the instance, then pull again.`,
    )
  }
  const files = nameStepFiles(pulled, kept.code)
  return {
    ...files.sources,
    // Written again only when the workflow differs: the person's own wording and comments stay.
    [WORKFLOW_FILE]:
      kept.workflow && sameWorkflow(kept.workflow.graph, files.graph)
        ? kept.workflow.text
        : workflowFileText(files.graph),
    [LOCAL_LAYOUT_FILE]: json({
      ...files.layout,
      edgeIds: edgeIdsOf(files.graph),
      order: files.graph.nodes.map((node) => node.id),
    }),
  }
}

/**
 * A pulled document as a folder's files. It is brought to today's form first,
 * as a save on the instance would, so the workflow's file can leave out what
 * every current workflow has.
 */
export function pulledFiles(ir: ArtifactIR): LocalFiles {
  const current = migrateArtifact(ir) as ArtifactIR
  return toLocalFiles(
    { ...current, nameStyle: current.nameStyle ?? 'typed' },
    { inlineHelpers: WORKFLOW_MODULE },
  )
}

/** The file each step's code already has in a folder, by node id: a pull keeps it. */
export interface LocalNames {
  code?: Record<string, string>
  /** The workflow's file as the folder has it, and the graph it reads as. */
  workflow?: { text: string; graph: LocalGraph }
}

/** The names in the folder as it is; none for a folder that is new or can't be read. */
export async function namesIn(dir: string): Promise<LocalNames> {
  const folder = await readWorkflowDir(dir).catch((error: unknown) => {
    if (error instanceof LinkError) throw error
    return null
  })
  if (!folder) return {}
  return {
    workflow: { text: folder.texts[WORKFLOW_FILE]!, graph: folder.files.graph },
    code: Object.fromEntries(
      folder.files.graph.nodes.flatMap((node) =>
        typeof node.code === 'string' ? [[node.id, node.code]] : [],
      ),
    ),
  }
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
): Promise<void> {
  const texts = folderTexts(files, await namesIn(dir))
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

function attempt<T>(read: () => T): T | null {
  try {
    return read()
  } catch {
    return null
  }
}

/**
 * Starts a workflow in a folder that has nothing in it: its files, and a
 * `state.json` that says the instance doesn't have it yet, so every file
 * counts as added and the first push creates it. False when the folder is in use.
 */
export async function startWorkflowDir(dir: string, files: LocalFiles): Promise<boolean> {
  const held = await readdir(dir).catch(() => [])
  if (held.length > 0) return false
  await writeWorkflowDir(dir, files, { workflowId: NOT_CREATED, graphHash: '', project: {} })
  await writeState(dir, {
    ...files.state,
    workflowId: NOT_CREATED,
    graphHash: '',
    files: {},
    project: {},
  })
  return true
}

/**
 * A folder's graph as it is written, for a reader that wants its name, kind,
 * runtime or nodes and no more. Null when the file can't be read.
 */
export async function graphIn(dir: string): Promise<Record<string, unknown> | null> {
  const written = await readFile(join(dir, WORKFLOW_FILE), 'utf8').catch(() => null)
  // A file too deeply nested to read is one that can't be read, never the end of the command.
  const read = written === null ? null : attempt(() => readWorkflowFile(written))
  return read?.ok ? (read.value.graph as unknown as Record<string, unknown>) : null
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
}

/** What stops a workflow file from being read, each problem with its line, as one message. */
export class WorkflowFileError extends Error {}

/**
 * Reads a workflow folder back: the workflow's file, the layout, the code of
 * each step and every other file in it. A file the workflow names and the
 * folder lacks is left out of `sources`: building the document says which node wanted it.
 */
export async function readWorkflowDir(dir: string): Promise<WorkflowDir> {
  const state = await okState(dir)
  const texts: Record<string, string> = {}
  for (const path of await sourceFiles(dir)) {
    texts[path] = await readFile(await target(dir, path), 'utf8')
  }
  const written = texts[WORKFLOW_FILE]
  if (written === undefined) throw new Error(`${join(dir, WORKFLOW_FILE)} is missing`)
  const layout = parsed<LocalLayout>(dir, LOCAL_LAYOUT_FILE, texts)
  const read = readWorkflowFile(
    written,
    isHashes(layout.edgeIds) ? layout.edgeIds : {},
    Array.isArray(layout.order) ? layout.order.filter((id) => typeof id === 'string') : [],
  )
  if (!read.ok) {
    throw new WorkflowFileError(
      read.problems
        .slice(0, SHOWN_FILE_PROBLEMS)
        .map((problem) => `${join(dir, WORKFLOW_FILE)}:${problem.line}: ${problem.message}`)
        .join('\n'),
    )
  }
  const sources = Object.fromEntries(
    Object.entries(texts).filter(([path]) => !OWN_FILES.includes(path)),
  )
  const { workflowId, graphHash, files, project, uncommitted, projectId, ...counters } = state
  // The workflow's file names no project file: the graph lists the ones the
  // instance holds that are still here, as the pulled document did.
  const held = Object.keys(project)
    .filter((path) => Object.hasOwn(sources, path))
    .sort()
  const asWritten = read.value.graph
  const graph: LocalGraph =
    held.length === 0
      ? asWritten
      : {
          ...asWritten,
          runtime: {
            ...asWritten.runtime,
            files: [...(asWritten.runtime?.files ?? []), ...held],
          },
        }
  return {
    files: { graph, layout, state: counters, sources },
    base: {
      workflowId,
      graphHash,
      files,
      project,
      ...(uncommitted && { uncommitted }),
      ...(typeof projectId === 'string' && { projectId }),
    },
    texts,
  }
}

/** A file with many problems names the first few: the rest usually follow from them. */
const SHOWN_FILE_PROBLEMS = 5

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
  const { kept, ignored } = await walk(dir)
  const present = new Set(kept)
  const copies = await ownLibraryFiles(dir)
  const changes: WorkflowDirChanges = {
    changed: [],
    added: [],
    removed: [],
    ignored,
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
async function walk(dir: string): Promise<{ kept: string[]; ignored: string[] }> {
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
  return { kept: paths.sort(), ignored: ignored.sort() }
}
