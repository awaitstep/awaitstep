import { nanoid } from 'nanoid'
import {
  PROJECT_HANDLERS_PATH,
  hasHandlerModules,
  migrateArtifact,
  projectHandlerModules,
  type ArtifactIR,
} from '@awaitstep/ir'
import {
  isUniqueViolation,
  type DatabaseAdapter,
  type UpsertWorkflowFileData,
  type WorkflowFile,
  type WorkflowVersion,
} from '@awaitstep/db'
import { foldProjectFiles, stripProjectOwnedRuntime } from './runtime-fold.js'
import { toFileSwaps, triggerEntryWrites, type EntrySwap } from './trigger-entry-files.js'
import { toWorkflowFileRows } from './project-files.js'
import { workflowLibraryUses } from './library-fold.js'
import { workflowCalls } from './call-references.js'
import { normalizeStepModules } from '@awaitstep/codegen'
import { canonicalJson, graphHash } from './graph-hash.js'

/** The 409 a save answers when the graph moved since the caller loaded it. */
export const VERSION_CHANGED = 'This workflow changed since it was loaded'

export type VersionSaveResult =
  /** 200: saved over the current version, or nothing to save; 201: a new version. */
  | { status: 200 | 201; version: WorkflowVersion; graphHash: string }
  /** Nothing written: the caller's base is not the latest graph, or the write lost twice. */
  | { status: 409; currentVersionId: string | null; currentGraphHash: string | null }

export type CommitResult = VersionSaveResult | { status: 404 | 422; error: string }

export interface PersistVersionInput {
  workflowId: string
  /** The validated document to store, before the project files are folded in. */
  ir: ArtifactIR
  userId: string
  /**
   * The `graphHash` the caller loaded, null for a workflow that had no version.
   * The save is refused when the latest version's differs.
   */
  baseGraphHash?: string | null
  /**
   * Always the next version, also over a latest one that never went out:
   * for a change its author must be able to go back from.
   */
  asNewVersion?: boolean
  /** The Assistant's turn that saves: the draft it first changes is kept, to undo it. */
  keptFor?: string
  /**
   * Project files this save adds to the table — an import's files, the
   * handlers.ts / package.json a legacy runtime block implies. Written in
   * the version's own unit, and never over a path stored meanwhile, so a
   * refused save leaves the table as it was and a writer who got to a path
   * first keeps it.
   */
  seeds?: UpsertWorkflowFileData[]
  /**
   * The HTTP entry seeded for a document with no project of its own. Kept
   * only while that is still so when the write happens: a save that lost
   * its race to another first save, or to a legacy handlers.ts, writes none.
   */
  freshSeeds?: UpsertWorkflowFileData[]
  /**
   * Stored entry files the Trigger node swaps from one stock scaffold to
   * another, or deletes. Each happens only while the file still holds the
   * scaffold it replaces: one changed meanwhile is left as it is.
   */
  entrySwaps?: EntrySwap[]
  /**
   * The workflow row's legacy trigger code, which a prepare folds in: its
   * `#modules/` imports count as uses too.
   */
  legacyTriggerCode?: string | null
}

/** What a save is judged against, read together so no write can slip between them. */
export interface SaveReads {
  latest: WorkflowVersion | null
  /**
   * The latest version has gone out on some account — live there now, since
   * taken down, or on its way out in a deploy still running — so it is kept
   * and a save starts the next version. A version that never went out is
   * saved over in place.
   */
  everDeployed: boolean
  files: WorkflowFile[]
}

export function readForSave(db: DatabaseAdapter, workflowId: string): Promise<SaveReads> {
  return Promise.all([
    db.getLatestVersionForSave(workflowId),
    db.listWorkflowFiles(workflowId),
  ]).then(([latest, files]) => ({
    latest: latest?.version ?? null,
    everDeployed: latest?.everDeployed ?? false,
    files,
  }))
}

/**
 * Unchanged-IR check for save dedup. Fast path is string equality; the
 * canonical comparison migrates the stored document first so the lazy
 * irVersion stamp (and key-order differences) never register as a change —
 * without it, every legacy workflow's first no-op save would spawn a
 * content-identical version row and a false "undeployed changes" state.
 */
export function irUnchanged(storedIr: string, newIr: string): boolean {
  if (storedIr === newIr) return true
  try {
    // A version saved before steps were modules holds bodies; the posted
    // document arrives normalised. Compared in one shape, so re-posting the
    // same old document is the no-op it always was.
    return (
      canonicalJson(inModuleForm(migrateArtifact(JSON.parse(storedIr)))) ===
      canonicalJson(inModuleForm(JSON.parse(newIr)))
    )
  } catch {
    return false
  }
}

/**
 * A document in the one shape two of them are compared in: its step code in
 * module form, and its project files by path. The files are a set: the order
 * a snapshot lists them in (the table's, or a save's seeds last) says nothing.
 * Anything that is not a document is left as it is.
 */
function inModuleForm(value: unknown): unknown {
  if (typeof value !== 'object' || value === null || !Array.isArray((value as ArtifactIR).nodes)) {
    return value
  }
  const ir = normalizeStepModules(value as ArtifactIR)
  const files = ir.runtime?.files
  if (!Array.isArray(files)) return ir
  return { ...ir, runtime: { ...ir.runtime, files: [...files].sort(byPath) } }
}

function byPath(a: { path: string }, b: { path: string }): number {
  return a.path < b.path ? -1 : a.path > b.path ? 1 : 0
}

/**
 * The text a version stores: the document with the live project files
 * snapshotted in and the settings those files own removed, so it is
 * self-contained and never carries a stale duplicate of handlers.ts or
 * package.json.
 */
function storedIrText(ir: ArtifactIR, files: readonly UpsertWorkflowFileData[]): string {
  return JSON.stringify(
    stripProjectOwnedRuntime(foldProjectFiles(ir, files, { useSnapshot: false }), files),
  )
}

function conflictWith(latest: WorkflowVersion | null): VersionSaveResult {
  return {
    status: 409,
    currentVersionId: latest?.id ?? null,
    currentGraphHash: latest ? graphHash(latest.ir) : null,
  }
}

/**
 * One attempt at the save, against what was just read. Null means the write
 * lost a race — another save landed on the row, a newer version appeared, or
 * the draft went out on an account between the read and the write — and the
 * caller reads again.
 *
 * Order: fold → unchanged → precondition → write. Unchanged comes before the
 * precondition so a save retried after a lost response, carrying the base it
 * had, answers 200 with its own result instead of a 409. The version, the
 * current-version pointer, the seeded and swapped files, the library usage
 * rows and the call rows are stored as one unit (`saveVersion`): a refused,
 * lost or failed write leaves every table as it was.
 */
async function trySave(
  db: DatabaseAdapter,
  reads: SaveReads,
  input: Omit<PersistVersionInput, 'files'>,
): Promise<VersionSaveResult | null> {
  const { latest, everDeployed } = reads
  const storedPaths = new Set(reads.files.map((file) => file.path))
  // The seeds were decided against the caller's read; this attempt's rows
  // may be newer (a lost race re-reads). A path stored meanwhile keeps its
  // content, and a handlers.ts seed is dropped once handler modules exist —
  // the two models never coexist, and a conversion may have landed between.
  const modular = hasHandlerModules(projectHandlerModules(reads.files))
  // And the other way: a handlers.ts stored meanwhile keeps handler modules out.
  const annotated = storedPaths.has(PROJECT_HANDLERS_PATH)
  const stillFresh = latest === null && reads.files.length === 0
  const seeds = [...(input.seeds ?? []), ...(stillFresh ? (input.freshSeeds ?? []) : [])].filter(
    (seed) =>
      !storedPaths.has(seed.path) &&
      !(modular && seed.path === PROJECT_HANDLERS_PATH) &&
      !(annotated && hasHandlerModules(projectHandlerModules([seed]))),
  )
  // Only swaps whose file is still the scaffold they expect, read in this attempt.
  const swaps = (input.entrySwaps ?? []).filter((swap) =>
    reads.files.some((file) => file.path === swap.path && file.hash === swap.expectedHash),
  )
  const swapped = reads.files.flatMap((file) => {
    const swap = swaps.find((candidate) => candidate.path === file.path)
    if (!swap) return [file]
    return swap.source === null ? [] : [{ ...file, source: swap.source }]
  })
  // By path, as the table lists them: the next read of it folds to the same text.
  const files = [...swapped, ...seeds].sort(byPath)
  const irString = storedIrText(input.ir, files)

  const baseMatches =
    input.baseGraphHash === undefined ||
    (latest ? graphHash(latest.ir) : null) === input.baseGraphHash

  // What follows the version in its unit: the version holds the seeds'
  // content, so the table gets them (a path stored meanwhile is left as it
  // is), and the usage and call rows follow the saved document, so Used by,
  // Delete's warning and the delete guard see a draft as soon as it is saved.
  const document = withLegacyTriggerCode(
    foldProjectFiles(input.ir, files, { useSnapshot: false }),
    input.legacyTriggerCode,
  )
  const follows = {
    workflowId: input.workflowId,
    seeds,
    swaps: toFileSwaps(input.workflowId, swaps),
    uses: workflowLibraryUses(document),
    calls: workflowCalls(document),
    ...(input.keptFor && { keptFor: input.keptFor }),
  }

  if (latest && irUnchanged(latest.ir, irString)) {
    // The version already holds these files; the table only catches up.
    if (baseMatches) await db.saveVersion({ ...follows, write: { as: 'kept', latest } })
    return { status: 200, version: latest, graphHash: graphHash(latest.ir) }
  }
  if (!baseMatches) return conflictWith(latest)

  // A latest version that never went out on any account is saved over in
  // place, unless the caller asked for a version of its own: it reads as saved by this person, now. The row's text, "still
  // newest" and "never went out" ride in the UPDATE.
  if (latest && !everDeployed && !input.asNewVersion) {
    const { version: saved } = await db.saveVersion({
      ...follows,
      write: { as: 'over', latest, ir: irString, createdBy: input.userId },
    })
    if (!saved) return null
    return { status: 200, version: saved, graphHash: graphHash(saved.ir) }
  }

  // First version, or the latest went out on some account: a new row at the next number.
  // The explicit number makes a concurrent creator the unique index's loser.
  try {
    const { version } = await db.saveVersion({
      ...follows,
      write: {
        as: 'new',
        id: nanoid(),
        ir: irString,
        createdBy: input.userId,
        version: (latest?.version ?? 0) + 1,
        // A latest version that never went out can still be saved over: the
        // row that follows it is written only while it holds the text read.
        ...(latest && !everDeployed && { after: latest }),
      },
    })
    if (!version) return null
    return { status: 201, version, graphHash: graphHash(irString) }
  } catch (err) {
    if (isUniqueViolation(err)) return null
    throw err
  }
}

/** One re-read after a lost race: a files-only commit may have landed, which does not move the graph. */
const ATTEMPTS = 2

/**
 * Stores `ir` as the workflow's current version: over the latest in place
 * while it never went out on any account, else as the next version. With `baseGraphHash`
 * the write only goes through while the latest version's graph is the one
 * the caller loaded — so Code and the canvas, each saving its own view of
 * the same document, cannot silently overwrite each other. A lost race
 * re-reads once; nothing is ever written on a 409.
 *
 * `reads` is what the caller already read for this save (`readForSave`),
 * so the route's own reads and the save's are one round of statements.
 */
export async function persistVersion(
  db: DatabaseAdapter,
  input: PersistVersionInput,
  reads?: SaveReads,
): Promise<VersionSaveResult> {
  let current = reads
  for (let attempt = 0; attempt < ATTEMPTS; attempt++) {
    const result = await trySave(db, current ?? (await readForSave(db, input.workflowId)), input)
    if (result) return result
    current = undefined
  }
  return conflictWith(await db.getLatestVersion(input.workflowId))
}

/**
 * A document with the workflow row's legacy trigger code beside its own, as
 * far as what it imports goes: a prepare folds the column in, so its
 * imports are bundled and have to be recorded as uses.
 */
export function withLegacyTriggerCode(
  ir: ArtifactIR,
  legacy: string | null | undefined,
): ArtifactIR {
  if (!legacy) return ir
  const own = ir.runtime?.triggerCode
  return { ...ir, runtime: { ...ir.runtime, triggerCode: own ? `${own}\n${legacy}` : legacy } }
}

/** The stored document, migrated, as the folds read it; null for a row that is not a JSON object. */
export function storedDocument(irText: string): ArtifactIR | null {
  try {
    const doc = migrateArtifact(JSON.parse(irText))
    if (doc === null || typeof doc !== 'object' || Array.isArray(doc)) return null
    return doc as ArtifactIR
  } catch {
    return null
  }
}

/**
 * Whether the live project files are other than the copy the version holds:
 * what a commit would write. A row that is no document holds no copy to differ from.
 */
export function filesChangedSince(
  version: Pick<WorkflowVersion, 'ir'>,
  files: readonly UpsertWorkflowFileData[],
): boolean {
  const ir = storedDocument(version.ir)
  return ir !== null && !irUnchanged(version.ir, storedIrText(ir, files))
}

/**
 * Snapshots the live project files into the current version, under the same
 * overwrite-or-create rule as a save and with the same no-op when nothing
 * changed. No client precondition: the graph is whatever the latest version
 * holds. Code calls this once per batch of file writes so a files-only edit
 * is versioned too, and a deploy of the newest version calls it first, so the
 * version that goes out holds the files that go out.
 */
export async function commitProjectFiles(
  db: DatabaseAdapter,
  input: {
    workflowId: string
    userId: string
    legacyTriggerCode?: string | null
    keptFor?: string
  },
  /** What the caller already read for this commit (`readForSave`); a lost race reads again. */
  first?: SaveReads,
): Promise<CommitResult> {
  for (let attempt = 0; attempt < ATTEMPTS; attempt++) {
    const reads = (attempt === 0 && first) || (await readForSave(db, input.workflowId))
    if (!reads.latest) return { status: 404, error: 'No version to commit into' }
    const ir = storedDocument(reads.latest.ir)
    if (!ir) {
      return {
        status: 422,
        error: 'The current version is not a document files can be committed into',
      }
    }
    // The Trigger node's entry files come back if a commit would drop them
    // (a delete in Code), as a graph save would bring them back.
    const entries = ir.trigger
      ? triggerEntryWrites({
          ir,
          hadTrigger: true,
          stored: reads.files,
          seeds: [],
          legacyTriggerCode: !!ir.runtime?.triggerCode || !!input.legacyTriggerCode?.trim(),
        })
      : { seeds: [], swaps: [] }
    const result = await trySave(db, reads, {
      ...input,
      ir,
      seeds: toWorkflowFileRows(input.workflowId, entries.seeds),
      entrySwaps: entries.swaps,
    })
    if (result) return result
  }
  return conflictWith(await db.getLatestVersion(input.workflowId))
}
