import { HTTPException } from 'hono/http-exception'
import type {
  AssistantProposalRead,
  AssistantProposalStore,
  DatabaseAdapter,
  UpsertWorkflowFileData,
  WorkflowFile,
  WorkflowFileSummary,
  WorkflowVersion,
} from '@awaitstep/db'
import type { AssistantCaller } from '../../lib/assistant-call.js'
import { byId, docOf, graphDelta, withDelta, type Delta } from './delta.js'
import { changesOf, deltaOf, listed, storeProposal } from './stored.js'
import { named, unitsOf } from './units.js'

type DraftReads = Pick<
  DatabaseAdapter,
  | 'getLatestGraph'
  | 'getLatestVersion'
  | 'getLatestVersionForSave'
  | 'getWorkflowVersion'
  | 'listWorkflowFiles'
  | 'listWorkflowFileSummaries'
  | 'listWorkflowFilePathsUnder'
  | 'listWorkflowFileSources'
  | 'getWorkflowFile'
  | 'getWorkflowFileHash'
>
type DraftWrites = Pick<DatabaseAdapter, 'saveVersion' | 'writeWorkflowFile' | 'deleteWorkflowFile'>

/** Gives a call of the Assistant the database it works on. */
export type DraftView = (db: DatabaseAdapter, caller: AssistantCaller) => DatabaseAdapter

/**
 * The database as the Assistant works on it: a workflow reads as its proposal
 * would make it, and what it saves becomes that proposal. The workflow itself
 * stays as it is until the person keeps a change, so the routes and their
 * rules are the same ones for both. A workflow without a version is written
 * directly: there is nothing yet that a change could be laid over.
 */
export function proposalView(store: AssistantProposalStore): DraftView {
  return (db, caller) => {
    // A press on Test runs the proposal; everything else a press does is about what is saved.
    if (!caller.turnId && !caller.proposed) return db
    const over = draftOver(db, store, caller)
    return new Proxy(db, {
      get(target, key) {
        if (Object.hasOwn(over, key)) return over[key as keyof typeof over]
        const value: unknown = Reflect.get(target, key, target)
        return typeof value === 'function' ? value.bind(target) : value
      },
    })
  }
}

function draftOver(
  db: DatabaseAdapter,
  store: AssistantProposalStore,
  { userId, turnId }: AssistantCaller,
): DraftReads & DraftWrites {
  // One request reads the same proposal many times.
  const reads = new Map<string, Promise<AssistantProposalRead>>()
  const read = (workflowId: string) => {
    const known = reads.get(workflowId) ?? store.read(userId, workflowId, turnId)
    reads.set(workflowId, known)
    return known
  }
  const deltaNow = async (workflowId: string) => deltaOf((await read(workflowId)).proposal)

  const laidOver = <V extends { ir: string }>(version: V, delta: Delta): V => {
    const saved = docOf(version.ir)
    return saved ? { ...version, ir: JSON.stringify(withDelta(saved, delta)) } : version
  }
  /** Only what waits: a workflow without a proposal reads as it is stored. */
  const over = async <V extends { ir: string }>(workflowId: string, version: V | null) => {
    if (!version) return null
    const { proposal } = await read(workflowId)
    return proposal ? laidOver(version, deltaOf(proposal)) : version
  }

  const propose = async (workflowId: string, delta: Delta, saved: string): Promise<boolean> => {
    if (!turnId) throw new HTTPException(403, { message: 'Nothing can be changed from here' })
    const { proposal } = await read(workflowId)
    const doc = docOf(saved)
    const units = doc ? named(unitsOf(delta), doc, delta) : unitsOf(delta)
    // What was decided on stays in the message it was in.
    const before = proposal?.turnId === turnId ? changesOf(proposal) : waitingOnly(proposal)
    const next = { turnId, delta, changes: listed(before, units) }
    const stored = await storeProposal(store, { userId, workflowId }, proposal, next, true)
    // Refused: someone else's write got there first, and is what the next read has to find.
    if (stored) reads.set(workflowId, Promise.resolve({ direct: false, proposal: stored }))
    else reads.delete(workflowId)
    return stored !== null
  }

  const files = async (workflowId: string): Promise<WorkflowFile[]> => {
    const [stored, delta] = await Promise.all([
      db.listWorkflowFiles(workflowId),
      deltaNow(workflowId),
    ])
    return filesWith(stored, delta, (file, change) => ({ ...file, ...change }), workflowId)
  }
  const summaries = async (workflowId: string): Promise<WorkflowFileSummary[]> => {
    const [stored, delta] = await Promise.all([
      db.listWorkflowFileSummaries(workflowId),
      deltaNow(workflowId),
    ])
    const summary = ({ source: _source, ...file }: WorkflowFile) => file
    return filesWith(
      stored,
      delta,
      (file, { hash, size }) => ({ ...file, hash, size }),
      workflowId,
      summary,
    )
  }

  /** The file parts of a proposal with these set, against what is stored; equal to it is no change. */
  const withFiles = async (
    workflowId: string,
    delta: Delta,
    set: ReadonlyMap<string, UpsertWorkflowFileData | null>,
    follows = false,
  ): Promise<Delta> => {
    if (set.size === 0) return delta
    const stored = new Map(
      (await db.listWorkflowFileSummaries(workflowId)).map((file) => [file.path, file.hash]),
    )
    const next = byId(Object.entries(delta.files))
    for (const [path, file] of set) {
      const base = delta.files[path] ? delta.files[path].base : (stored.get(path) ?? null)
      if ((file?.hash ?? null) === (stored.get(path) ?? null)) delete next[path]
      else {
        next[path] = {
          base,
          file: file && { source: file.source, hash: file.hash, size: file.size },
          ...(follows && { follows }),
        }
      }
    }
    return { ...delta, files: next }
  }

  return {
    getLatestGraph: async (id) => over(id, await db.getLatestGraph(id)),
    getLatestVersion: async (id) => over(id, await db.getLatestVersion(id)),
    getWorkflowVersion: async (id, versionId) => {
      const version = await db.getWorkflowVersion(id, versionId)
      if (!version || !(await read(id)).proposal) return version
      const newest = await db.getLatestGraph(id)
      return newest?.id === versionId ? over(id, version) : version
    },
    getLatestVersionForSave: async (id) => {
      const latest = await db.getLatestVersionForSave(id)
      if (!latest || (await read(id)).direct) return latest
      // It is not written over: whether it went out makes no difference to a proposal.
      return { version: (await over(id, latest.version))!, everDeployed: false }
    },
    listWorkflowFiles: files,
    listWorkflowFileSummaries: summaries,
    listWorkflowFilePathsUnder: async (id, folder) => {
      const prefix = folder.endsWith('/') ? folder : `${folder}/`
      return (await summaries(id))
        .filter(({ path }) => path.startsWith(prefix))
        .map(({ path }) => ({ path }))
    },
    listWorkflowFileSources: async (id, paths) =>
      (await files(id))
        .filter(({ path }) => paths.includes(path))
        .map(({ path, source }) => ({ path, source })),
    getWorkflowFile: async (id, path) => (await files(id)).find((f) => f.path === path) ?? null,
    getWorkflowFileHash: async (id, path) =>
      (await summaries(id)).find((file) => file.path === path)?.hash ?? null,

    async saveVersion(save) {
      const { workflowId, write } = save
      if ((await read(workflowId)).direct) return db.saveVersion(save)
      const [newest, delta] = await Promise.all([
        db.getLatestVersion(workflowId),
        deltaNow(workflowId),
      ])
      const saved = newest && docOf(newest.ir)
      const next = docOf(write.as === 'kept' ? write.latest.ir : write.ir)
      if (!saved || !next) {
        throw new HTTPException(409, { message: 'This workflow can’t be changed here' })
      }
      const paths = new Map((await summaries(workflowId)).map((file) => [file.path, file.hash]))
      const set = new Map<string, UpsertWorkflowFileData | null>()
      for (const seed of save.seeds ?? []) if (!paths.has(seed.path)) set.set(seed.path, seed)
      for (const swap of save.swaps ?? []) {
        if (paths.get(swap.path) === swap.expectedHash) set.set(swap.path, swap.file)
      }
      const graph = { ...graphDelta(saved, next, delta), files: delta.files }
      const proposed = await withFiles(workflowId, graph, set, true)
      if (!(await propose(workflowId, proposed, newest.ir))) {
        return { version: null, filesWritten: 0 }
      }
      const version: WorkflowVersion = laidOver(newest, proposed)
      return { version, filesWritten: set.size }
    },
    async writeWorkflowFile(write) {
      const { workflowId, path } = write.file
      if ((await read(workflowId)).direct) return db.writeWorkflowFile(write)
      const [there, delta, newest] = await Promise.all([
        summaries(workflowId),
        deltaNow(workflowId),
        db.getLatestGraph(workflowId),
      ])
      const current = there.find((file) => file.path === path)
      const others = there.filter((file) => file !== current)
      const total = others.reduce((sum, file) => sum + file.size, write.file.size)
      const { mode, limits } = write
      const allowed =
        mode === 'put' ||
        (mode === 'create'
          ? !current
          : current && (mode.replace === '*' || mode.replace === current.hash))
      const fits = total <= limits.maxTotalBytes && (current || others.length < limits.maxFiles)
      if (!allowed || !fits) return null
      const proposed = await withFiles(workflowId, delta, new Map([[path, write.file]]))
      if (!(await propose(workflowId, proposed, newest?.ir ?? ''))) return null
      return (await summaries(workflowId)).find((file) => file.path === path) ?? null
    },
    async deleteWorkflowFile(removal) {
      const { workflowId, path, expectedHash } = removal
      if ((await read(workflowId)).direct) return db.deleteWorkflowFile(removal)
      const [there, delta, newest] = await Promise.all([
        summaries(workflowId),
        deltaNow(workflowId),
        db.getLatestGraph(workflowId),
      ])
      const current = there.find((file) => file.path === path)
      if (!current || (expectedHash !== undefined && expectedHash !== current.hash)) return false
      const proposed = await withFiles(workflowId, delta, new Map([[path, null]]))
      return propose(workflowId, proposed, newest?.ir ?? '')
    },
  }
}

function waitingOnly(proposal: AssistantProposalRead['proposal']) {
  return changesOf(proposal).filter((change) => change.state === 'waiting')
}

/** The stored files with a proposal's laid over them, by path as the table lists them. */
function filesWith<F extends WorkflowFileSummary>(
  stored: readonly F[],
  delta: Delta,
  replaced: (file: F, change: { source: string; hash: string; size: number }) => F,
  workflowId: string,
  made: (file: WorkflowFile) => F = (file) => file as unknown as F,
): F[] {
  const known = new Set(stored.map(({ path }) => path))
  const now = new Date().toISOString()
  const added = Object.entries(delta.files).flatMap(([path, { file }]) =>
    file && !known.has(path)
      ? [made({ id: path, workflowId, path, ...file, createdAt: now, updatedAt: now })]
      : [],
  )
  return [
    ...stored.flatMap((file) => {
      const change = delta.files[file.path]
      if (!change) return [file]
      return change.file ? [replaced(file, change.file)] : []
    }),
    ...added,
  ].sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0))
}
