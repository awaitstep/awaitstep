import { triggerEntryChanges } from '@awaitstep/codegen'
import { PROJECT_HANDLERS_PATH, type ArtifactIR, type ProjectFile } from '@awaitstep/ir'
import type { DatabaseAdapter, WorkflowFile, WorkflowFileSwap } from '@awaitstep/db'
import { toWorkflowFileRows } from './project-files.js'

/** A stored file a save swaps from one stock source to another (or deletes), only while it still holds that source. */
export interface EntrySwap {
  path: string
  /** The hash the stored file must still have. */
  expectedHash: string
  /** The new source; null deletes the file. */
  source: string | null
}

/**
 * What a save does to the project's entry files for its Trigger node: new
 * files join `seeds` (written only where absent), and a stored file still
 * holding a stock scaffold is swapped. A project still on annotated trigger
 * code keeps that model, so nothing here touches it.
 */
export function triggerEntryWrites(input: {
  ir: ArtifactIR
  hadTrigger: boolean
  stored: readonly (ProjectFile & { hash: string })[]
  seeds: readonly ProjectFile[]
  legacyTriggerCode: boolean
  /** The save was confirmed: adding the node replaces these changed entry files too. */
  replacePaths?: readonly string[]
}): { seeds: ProjectFile[]; swaps: EntrySwap[] } {
  const seeds = [...input.seeds]
  const files = [...input.stored, ...seeds]
  if (input.legacyTriggerCode || files.some((file) => file.path === PROJECT_HANDLERS_PATH)) {
    return { seeds, swaps: [] }
  }
  const swaps: EntrySwap[] = []
  const changes = triggerEntryChanges({
    trigger: input.ir.trigger,
    hadTrigger: input.hadTrigger,
    target: input.ir.kind === 'script' ? 'script' : 'workflow',
    files,
    ...(input.replacePaths && { replacePaths: input.replacePaths }),
  })
  for (const change of changes) {
    const stored = input.stored.find((file) => file.path === change.path)
    if (change.replaces === undefined) {
      if (change.source !== null) seeds.push({ path: change.path, source: change.source })
    } else if (stored) {
      swaps.push({ path: change.path, expectedHash: stored.hash, source: change.source })
    } else {
      // A file this same save brings (an import): change it before it is written.
      const at = seeds.findIndex((seed) => seed.path === change.path)
      if (change.source === null) seeds.splice(at, 1)
      else seeds[at] = { path: change.path, source: change.source }
    }
  }
  return { seeds, swaps }
}

/**
 * Brings a project's entry files in line with its Trigger node before a run
 * or deploy, as a save would have: stock scaffolds become the node's. What
 * runs is always the planned files. They are written back as one unit, and
 * only while the version planned against is still the latest, unchanged —
 * checked in each write's own statement — so a save that removed the node
 * meanwhile is never undone; a swap is also guarded on the file's hash, and
 * the read-back shows whoever won.
 */
export async function reconcileTriggerEntries(
  db: DatabaseAdapter,
  input: {
    workflowId: string
    /** The stored version row the run reads: its id and text. */
    version: { id: string; ir: string }
    ir: ArtifactIR
    files: readonly WorkflowFile[]
    legacyTriggerCode: boolean
  },
): Promise<WorkflowFile[]> {
  const { workflowId, ir, files } = input
  if (!ir.trigger) return [...files]
  const { seeds, swaps } = triggerEntryWrites({
    ir,
    hadTrigger: false,
    stored: files,
    seeds: [],
    legacyTriggerCode: input.legacyTriggerCode,
  })
  if (seeds.length === 0 && swaps.length === 0) return [...files]
  const seedRows = toWorkflowFileRows(workflowId, seeds)
  const planned = plannedFiles(files, swaps, seedRows)
  // One unit, each write checked in its own statement against the version
  // planned against (and a swap against its file's hash).
  const { filesWritten } = await db.saveVersion({
    workflowId,
    write: { as: 'kept', latest: input.version },
    seeds: seedRows,
    swaps: toFileSwaps(workflowId, swaps),
  })
  if (filesWritten === 0) {
    // Nothing went in: the version moved on, or other writers got to every file first.
    const latest = await db.getLatestVersion(workflowId)
    if (latest?.id !== input.version.id || latest.ir !== input.version.ir) return planned
  }
  // Read back: a guarded write that lost to another writer leaves that writer's file.
  return db.listWorkflowFiles(workflowId)
}

/** The swaps as the rows a save stores. */
export function toFileSwaps(workflowId: string, swaps: readonly EntrySwap[]): WorkflowFileSwap[] {
  return swaps.map((swap) => ({
    path: swap.path,
    expectedHash: swap.expectedHash,
    file:
      swap.source === null
        ? null
        : toWorkflowFileRows(workflowId, [{ path: swap.path, source: swap.source }])[0]!,
  }))
}

/** The stored files with the swaps and seeds applied, without writing them. */
export function plannedFiles(
  files: readonly WorkflowFile[],
  swaps: readonly EntrySwap[],
  seeds: readonly Omit<WorkflowFile, 'createdAt' | 'updatedAt'>[],
): WorkflowFile[] {
  const swapped = files.flatMap((file) => {
    const swap = swaps.find((candidate) => candidate.path === file.path)
    if (!swap) return [file]
    if (swap.source === null) return []
    const [row] = toWorkflowFileRows(file.workflowId, [{ path: file.path, source: swap.source }])
    return [{ ...file, source: row!.source, hash: row!.hash, size: row!.size }]
  })
  const added = seeds
    .filter((seed) => !files.some((file) => file.path === seed.path))
    .map((seed) => ({ ...seed, createdAt: '', updatedAt: '' }) as WorkflowFile)
  return [...swapped, ...added]
}
