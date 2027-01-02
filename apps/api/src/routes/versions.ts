import { kindMismatch, withItemKind } from '../lib/kind-lock.js'
import { wideWorkflow } from '../lib/workflow-row.js'
import { notInstalledOnSave } from '../lib/workflow-prepare.js'
import { Hono, type Context } from 'hono'
import { z } from 'zod'
import { nanoid } from 'nanoid'
import { zValidator } from '../lib/validation.js'
import { paginationQuerySchema } from '../lib/pagination.js'
import {
  MAX_PROJECT_FILE_BYTES,
  projectFilePathError,
  validateArtifact,
  withNameStyle,
  triggerSizeProblem,
  workflowTriggerSchema,
  migrateArtifact,
  type ArtifactIR,
  type WorkflowTrigger,
} from '@awaitstep/ir'
import {
  generatedCodeProblems,
  generationLimitProblems,
  normalizeStepModules,
  stepModuleProblems,
  type TriggerSaveNotice,
} from '@awaitstep/codegen'
import {
  defaultHandlerSeeds,
  legacyRuntimeSeeds,
  withoutStaleProjectRuntime,
} from '../lib/runtime-fold.js'
import { projectWriteRuleErrors } from '../lib/project-write-rules.js'
import { newProjectFileProblems } from '../lib/source-check.js'
import { plannedFiles, triggerEntryWrites } from '../lib/trigger-entry-files.js'
import { hasDeploySchedules, triggerNoticesFor } from '../lib/trigger-save-preview.js'
import { snapshotFilesOf, toWorkflowFileRows } from '../lib/project-files.js'
import { graphHash } from '../lib/graph-hash.js'
import { keptForTurn } from '../lib/assistant-call.js'
import { isSession } from '../middleware/auth.js'
import { createLogger } from '../lib/logger.js'
import { callWarnings } from '../lib/call-reach.js'
import { typedDollarWarnings, type SaveWarning } from '../lib/typed-dollar-warnings.js'
import {
  VERSION_CHANGED,
  commitProjectFiles,
  persistVersion,
  readForSave,
  storedDocument,
  withLegacyTriggerCode,
  type VersionSaveResult,
} from '../lib/version-save.js'
import { workflowLibraryUses } from '../lib/library-fold.js'
import { workflowCalls } from '../lib/call-references.js'
import { recordAudit, type AuditRecord } from '../lib/audit.js'
import {
  TOO_MANY_NODES,
  nodeLimitFor,
  saveNodeLimitProblem,
  storedNodeCount,
} from '../lib/node-limit.js'
import type { AppEnv } from '../types.js'
import { versionDetailRecord, versionPageRecord } from '../lib/list-records.js'

const log = createLogger('versions')

/** A save that asked for installed nodes only, and names the ones that are not. */
export const NODES_NOT_INSTALLED = 'Install these nodes in the organization first'

/** The newest versions can't be deleted: a bad deploy always has something to roll back to. */
const KEPT_VERSIONS = 3
const CHANGED_WHILE_DELETING = 'The version changed while it was being deleted. Try again.'

// `ir` is validated by migrateArtifact + validateArtifact in the handler —
// a second zod parse here would strip keys before migration runs and double
// the schema work on every autosave.
const createVersionSchema = z.object({
  ir: z.unknown(),
  /** The `graphHash` the client loaded (`GET /full`, or the last save's answer). */
  baseGraphHash: z.string().min(1).max(64).optional(),
  /**
   * The save was confirmed: adding a Trigger node replaces these entry files
   * someone changed (they stay in the version history).
   */
  replaceEntries: z.array(z.string().min(1).max(512)).max(4).optional(),
  /**
   * Refuse the save when a node's type is not installed in the organization,
   * naming each. Off by default: a save without it stores the document and the
   * check names them afterwards.
   */
  requireInstalledNodes: z.boolean().optional(),
})

/** At most this many entry files go with one preview: fetch and scheduled. */
const MAX_PREVIEW_FILES = 8

const entryPreviewSchema = z.object({
  /** The node the save would write; null removes it. Checked in the handler, depth first. */
  trigger: z.unknown(),
  /** Entry-file changes the same save writes; a null source deletes. */
  files: z
    .array(
      z.object({
        path: z.string().min(1).max(512),
        source: z.string().max(MAX_PROJECT_FILE_BYTES).nullable(),
      }),
    )
    .max(MAX_PREVIEW_FILES)
    .default([]),
})

const lockVersionSchema = z.object({
  locked: z.boolean(),
})

/** Why a key or agent app can't unlock a version. */
export const UNLOCK_BY_PERSON = 'Only a person can unlock a version. Unlock it in the dashboard.'

/** What a stored row that cannot be read vouches for: nothing. */
const NOTHING_STORED: Pick<ArtifactIR, 'runtime' | 'nameStyle'> = {}

/** A save's answer: the version row with its graph hash, or the 409 with the current one. */
function saveResponse(
  c: Context<AppEnv>,
  result: VersionSaveResult,
  warnings: readonly SaveWarning[] = [],
  triggerNotices: readonly TriggerSaveNotice[] = [],
) {
  if (result.status === 409) {
    const { currentVersionId, currentGraphHash } = result
    return c.json({ error: VERSION_CHANGED, currentVersionId, currentGraphHash }, 409)
  }
  return c.json(
    {
      ...result.version,
      graphHash: result.graphHash,
      ...(warnings.length > 0 && { warnings }),
      ...(triggerNotices.length > 0 && { triggerNotices }),
    },
    result.status,
  )
}

/** Where a version event is recorded: the workflow's workspace, under its name. */
function workflowAudit(
  c: Context<AppEnv>,
  workflowId: string,
): Omit<AuditRecord, 'event'> & {
  facts: { name: string }
} {
  const workflow = c.get('workflow')
  return {
    facts: { name: workflow?.name ?? workflowId },
    projectId: workflow?.projectId ?? c.get('projectId'),
    workspaceId: workflow?.workspaceId ?? c.get('workspaceId'),
  }
}

export const versions = new Hono<AppEnv>()

versions.get('/:workflowId/versions', zValidator('query', paginationQuerySchema), async (c) => {
  const db = c.get('db')
  const { cursor, limit } = c.req.valid('query')
  const result = await db.listVersionsByWorkflow(c.req.param('workflowId'), { cursor, limit })
  return c.json(versionPageRecord(result))
})

versions.get('/:workflowId/versions/:versionId', async (c) => {
  const db = c.get('db')
  const version = await db.getWorkflowVersion(c.req.param('workflowId'), c.req.param('versionId'))
  if (!version) return c.json({ error: 'Not found' }, 404)
  return c.json(versionDetailRecord(version))
})

versions.post('/:workflowId/versions', zValidator('json', createVersionSchema), async (c) => {
  const db = c.get('db')
  const workflowId = c.req.param('workflowId')
  const body = c.req.valid('json')

  // New saves are stamped to the current IR version; stored v1 rows migrate
  // lazily on their next save rather than being rewritten in place.
  // A document with no kind is the item's, so a function's is judged as one.
  const scoped = c.get('workflow')
  const migratedIr = migrateArtifact(withItemKind(body.ir, scoped?.kind))
  const validation = validateArtifact(migratedIr)
  if (!validation.ok) {
    return c.json({ error: 'Invalid IR', details: validation.errors }, 400)
  }
  // The kind is the item's, fixed when it was created: a document of the other kind is refused.
  const wrongKind = scoped ? kindMismatch(validation.value, scoped.kind) : []
  if (wrongKind.length > 0) {
    return c.json({ error: 'Invalid IR', details: wrongKind }, 400)
  }
  // Past the generator's limits (too many nodes, names or levels) the graph is refused before
  // anything below walks it, as a revert is.
  const limitProblems = generationLimitProblems(validation.value)
  if (limitProblems.length > 0) {
    return c.json({ error: 'Invalid IR', details: limitProblems }, 400)
  }
  // A step's code is a module. A body (statements) is still accepted and
  // wrapped here, so a version is stored in module form from its next save;
  // a module must export the function the worker imports, named after the step.
  // How its code writes names comes first: the checks below read by those names. A document that
  // doesn't say keeps what the latest version does, and a first version gets lowercase names.
  const styleReads =
    scoped && !validation.value.nameStyle ? await readForSave(db, workflowId) : null
  const styleBefore = styleReads?.latest
    ? (storedDocument(styleReads.latest.ir) ?? NOTHING_STORED)
    : null
  const savedIr = normalizeStepModules(withNameStyle(validation.value, styleBefore))
  const moduleProblems = stepModuleProblems(savedIr)
  if (moduleProblems.length > 0) {
    return c.json({ error: 'Invalid IR', details: moduleProblems }, 400)
  }
  // What its generated code could not run as drawn is refused here, as the
  // editor's Save refuses it, and not first at a deploy: a caller with a key
  // sees no editor, and would otherwise store a workflow that cannot run.
  const codeProblems = generatedCodeProblems(savedIr)
  if (codeProblems.length > 0) {
    return c.json({ error: 'Invalid IR', details: codeProblems }, 400)
  }

  if (!c.get('workflow')) return c.json({ error: 'Workflow not found' }, 404)
  // Everything the save is judged against, in one round: the files decide
  // the seeds below, the version and deployment decide how it is written,
  // and the workflow's own columns (a trigger-code setting still in use) are
  // read here, by the one handler that judges them.
  // What it calls out of its reach, or not deployed where it is, is said with
  // the save, not refused: a deploy, a test session and a local run refuse it.
  const [reads, unreachable, workflow, nodeLimit, notInstalled] = await Promise.all([
    styleReads ?? readForSave(db, workflowId),
    callWarnings(db, workflowId, c.get('organizationId'), savedIr),
    wideWorkflow(c),
    nodeLimitFor(c),
    body.requireInstalledNodes
      ? notInstalledOnSave(savedIr, c.get('nodeRegistry'), (types) =>
          db.listInstalledNodeIds(c.get('organizationId'), types),
        )
      : [],
  ])
  if (!workflow) return c.json({ error: 'Workflow not found' }, 404)
  if (notInstalled.length > 0) {
    return c.json({ error: NODES_NOT_INSTALLED, details: notInstalled }, 422)
  }
  const storedFiles = reads.files

  // A file snapshot or legacy trigger-code / dependencies block is honoured
  // on a first version and, after that, only where the latest stored version
  // carries the same field: a stale copy (a document loaded before Code
  // deleted the files) must not bring them back, and the files are the way
  // to add either. A stored row that cannot be read vouches for nothing.
  const latestDoc = reads.latest ? storedDocument(reads.latest.ir) : null
  // Judged against the latest version: one already over a limit lowered since
  // still saves while it adds no nodes.
  const overLimit = saveNodeLimitProblem(savedIr, nodeLimit, storedNodeCount(latestDoc))
  if (overLimit) return c.json({ error: TOO_MANY_NODES, details: [overLimit] }, 422)
  const ir = withoutStaleProjectRuntime(
    savedIr,
    reads.latest ? (latestDoc ?? NOTHING_STORED) : null,
  )

  // The project-file table is the truth. An IR that arrives carrying files
  // before the table has any (an import) seeds it once, and inline trigger
  // code / dependencies become handlers.ts / package.json when the project
  // has none yet, so later saves, deploys and the code workspace all see
  // the same set.
  const importedFiles = ir.runtime?.files ?? []
  const seeds = storedFiles.length === 0 ? [...importedFiles] : []
  seeds.push(
    ...legacyRuntimeSeeds(
      ir.runtime,
      [...storedFiles, ...seeds].map((f) => f.path),
    ),
  )
  // A new workflow or function gets its HTTP entry as a file it can edit:
  // once, on the first version of a document that brings no project of its
  // own (an import ships what it has; a fresh canvas save has nothing). A
  // workflow whose trigger-code setting is still in use keeps that model —
  // a handler module beside it would be refused, and converting is a
  // deliberate action. A document with a Trigger node (or one that just lost
  // it) gets its entry files from the node instead, below.
  const hadTrigger = !!latestDoc?.trigger
  const freshProject =
    !ir.trigger &&
    !hadTrigger &&
    !reads.latest &&
    storedFiles.length === 0 &&
    importedFiles.length === 0 &&
    !ir.runtime?.triggerCode &&
    !ir.runtime?.dependencies &&
    !workflow.triggerCode?.trim()
  const freshSeeds = freshProject
    ? defaultHandlerSeeds(
        ir.kind === 'script' ? 'script' : 'workflow',
        ir.runtime,
        [...storedFiles, ...seeds].map((f) => f.path),
      )
    : []
  // With a Trigger node, handlers/fetch.ts (and handlers/scheduled.ts while it
  // has schedules) call the node: one file per entry, which people and agents
  // edit. Stock scaffolds are swapped as the node comes and goes; a file
  // someone changed is left as it is.
  const entries = triggerEntryWrites({
    ir,
    hadTrigger,
    stored: storedFiles,
    seeds,
    legacyTriggerCode: !!ir.runtime?.triggerCode || !!workflow.triggerCode?.trim(),
    ...(body.replaceEntries && { replacePaths: body.replaceEntries }),
  })
  seeds.splice(0, seeds.length, ...entries.seeds)
  // Stored snapshots are grandfathered by `validateProjectFiles`, but a path
  // that is new to this save is a write and meets the same rules as a
  // `PUT /files`: generated paths (`worker.ts`, `nodes/**`, `awaitstep/**`, …)
  // and the step-source folder (`steps/**`) are refused, and so are the
  // handler rules (annotation file beside modules, look-alike names, a
  // second file for one entry) and the manifest contract — or a first save
  // could smuggle past the per-file write rules a project no deploy accepts.
  const storedPaths = new Set(storedFiles.map((file) => file.path))
  const newSeeds = [...seeds, ...freshSeeds].filter((file) => !storedPaths.has(file.path))
  const pathProblems = newSeeds.flatMap((file) => {
    const error = projectFilePathError(file.path)
    return error ? [{ path: file.path, message: error }] : []
  })
  if (pathProblems.length === 0 && newSeeds.length > 0) {
    const writeErrors = await projectWriteRuleErrors({
      db,
      workflow,
      version: reads.latest,
      existing: storedFiles,
      changes: newSeeds.map(({ path, source }) => ({ path, source })),
    })
    pathProblems.push(...writeErrors.map(({ path, message }) => ({ path, message })))
  }
  if (pathProblems.length > 0) {
    return c.json({ error: 'Invalid project file path', details: pathProblems }, 422)
  }
  // Files a save adds meet the limits a `PUT /files` does: inline code was
  // checked as a document only, never as the file it becomes.
  if (newSeeds.length > 0) {
    const problems = newProjectFileProblems(
      storedFiles,
      plannedFiles(storedFiles, entries.swaps, toWorkflowFileRows(workflowId, newSeeds)),
      newSeeds.map((file) => file.path),
    )
    if (problems.length > 0) {
      return c.json({ error: 'Invalid project files', details: problems }, 422)
    }
  }

  // Persist the schema-parsed value (unknown top-level keys stripped, as the
  // previous zValidator parse did); the save folds the project files in and
  // writes the seeds only when it writes the version. What it does to how
  // runs start is said with it, for callers that saw no dialog (access keys).
  const [result, triggerNotices] = await Promise.all([
    persistVersion(
      db,
      {
        workflowId,
        ir,
        userId: c.get('userId'),
        baseGraphHash: body.baseGraphHash,
        seeds: toWorkflowFileRows(workflowId, seeds),
        freshSeeds: toWorkflowFileRows(workflowId, freshSeeds),
        entrySwaps: entries.swaps,
        legacyTriggerCode: workflow.triggerCode,
        ...keptForTurn(c),
      },
      reads,
    ),
    // Said with the save, never in its way: a failed read here leaves the
    // written version standing and the notices out.
    triggerNoticesFor({
      db,
      workflowId,
      kind: ir.kind === 'script' ? 'script' : 'workflow',
      saved: latestDoc?.trigger,
      next: ir.trigger,
      hasVersion: !!reads.latest,
      stored: storedFiles,
    }).catch((err: unknown) => {
      log.warn(`Couldn’t work out the trigger notices of a save (workflow ${workflowId})`, err)
      return []
    }),
  ])
  const warnings = [...unreachable, ...typedDollarWarnings(ir)]
  return saveResponse(c, result, warnings, triggerNotices)
})

/**
 * What a save of this Trigger node (and these entry-file changes) would do to
 * how runs start, for the dashboard to ask about first. Writes nothing.
 */
versions.post(
  '/:workflowId/versions/entry-preview',
  zValidator('json', entryPreviewSchema),
  async (c) => {
    const db = c.get('db')
    const workflowId = c.req.param('workflowId')
    const body = c.req.valid('json')
    const workflow = c.get('workflow')
    if (!workflow) return c.json({ error: 'Workflow not found' }, 404)
    // The schema recurses, and the save compiles patterns: a too-deep or too-large document is refused first.
    const tooLarge = triggerSizeProblem(body.trigger)
    if (tooLarge) return c.json({ error: 'Invalid trigger', details: [tooLarge] }, 400)
    const parsed = workflowTriggerSchema.nullable().safeParse(body.trigger ?? null)
    if (!parsed.success) {
      return c.json({ error: 'Invalid trigger', details: parsed.error.issues }, 400)
    }
    // Its shape is checked; its inputs are only counted, so their rules can wait for the save.
    const next = (parsed.data ?? undefined) as WorkflowTrigger | undefined
    // Old deploy-setting schedules only matter when the node is added; read
    // beside the save's own reads rather than after them.
    const [reads, deploySchedules] = await Promise.all([
      readForSave(db, workflowId),
      next ? hasDeploySchedules(db, workflowId) : false,
    ])
    const latestDoc = reads.latest ? storedDocument(reads.latest.ir) : null
    const notices = await triggerNoticesFor({
      db,
      workflowId,
      kind: workflow.kind === 'script' ? 'script' : 'workflow',
      saved: latestDoc?.trigger,
      next,
      hasVersion: !!reads.latest,
      stored: reads.files,
      edits: body.files,
      deploySchedules,
    })
    return c.json({ notices })
  },
)

/**
 * Snapshots the live project files into the current version — the version a
 * files-only edit in Code lands in. Same overwrite-or-create rule and no-op
 * as a save; no precondition, since the graph is whatever the version holds.
 */
versions.post('/:workflowId/versions/commit', async (c) => {
  const workflow = await wideWorkflow(c)
  if (!workflow) return c.json({ error: 'Workflow not found' }, 404)
  const result = await commitProjectFiles(c.get('db'), {
    workflowId: workflow.id,
    userId: c.get('userId'),
    legacyTriggerCode: workflow.triggerCode,
    ...keptForTurn(c),
  })
  if ('error' in result) return c.json({ error: result.error }, result.status)
  return saveResponse(c, result)
})

versions.patch(
  '/:workflowId/versions/:versionId',
  zValidator('json', lockVersionSchema),
  async (c) => {
    const db = c.get('db')
    const workflowId = c.req.param('workflowId')
    const versionId = c.req.param('versionId')
    const { locked } = c.req.valid('json')
    // The lock guards a live version against a mistaken take down or delete: a
    // key or agent app that may do those must not be able to lift it first, as
    // with project and workspace locks. Locking stays open to them.
    if (!locked && !isSession(c)) return c.json({ error: UNLOCK_BY_PERSON }, 403)

    // One statement: the workflow rides in its WHERE, so another workflow's
    // version reads as missing, and the answer is the row as written.
    const updated = await db.setVersionLocked(versionId, workflowId, locked)
    if (!updated) return c.json({ error: 'Not found' }, 404)
    return c.json(updated)
  },
)

versions.post('/:workflowId/versions/:versionId/revert', async (c) => {
  const db = c.get('db')
  const workflowId = c.req.param('workflowId')
  const versionId = c.req.param('versionId')

  // The version with the latest version's node count (what a save is judged
  // by), and beside them the workflow's trigger-code setting its uses are
  // judged with and the organization's node limit.
  const [target, workflow, nodeLimit] = await Promise.all([
    db.getVersionForRevert(workflowId, versionId),
    wideWorkflow(c),
    nodeLimitFor(c),
  ])
  if (!target) return c.json({ error: 'Not found' }, 404)
  const targetVersion = target.version

  // Revert reproduces the target's IR as a new version. The project-file
  // table follows the snapshot, so the current version deploys the reverted
  // files rather than whatever was live.
  // The reverted graph is judged as a save is: what it calls out of reach is said.
  const revertedDoc = withItemKind(storedDocument(targetVersion.ir), c.get('workflow')?.kind)
  // A revert is a save: a version kept from before a ceiling or a lower limit
  // comes back only within them, as the same document saved now would.
  // A version of the other kind (stored before kinds were locked) does not come back.
  const scoped = c.get('workflow')
  const wrongKind = revertedDoc && scoped ? kindMismatch(revertedDoc, scoped.kind) : []
  if (wrongKind.length > 0) return c.json({ error: 'Invalid IR', details: wrongKind }, 400)
  if (revertedDoc && Array.isArray(revertedDoc.nodes) && Array.isArray(revertedDoc.edges)) {
    const limitProblems = generationLimitProblems(revertedDoc)
    if (limitProblems.length > 0) {
      return c.json({ error: 'Invalid IR', details: limitProblems }, 400)
    }
    const overLimit = saveNodeLimitProblem(revertedDoc, nodeLimit, target.latestNodes)
    if (overLimit) return c.json({ error: TOO_MANY_NODES, details: [overLimit] }, 422)
  }
  // The new version, the pointer, the file table, the uses and the calls are one unit:
  // a failed write never leaves the files reverted under a version that is not.
  const [saved, unreachable] = await Promise.all([
    db.saveVersion({
      workflowId,
      write: { as: 'new', id: nanoid(), ir: targetVersion.ir, createdBy: c.get('userId') },
      files: toWorkflowFileRows(workflowId, snapshotFilesOf(targetVersion.ir)),
      // The reverted document is current now: its uses and calls replace the
      // ones the version it replaced recorded, or the delete guard and
      // Delete's warning would judge the wrong code.
      ...(revertedDoc && {
        uses: workflowLibraryUses(withLegacyTriggerCode(revertedDoc, workflow?.triggerCode)),
        calls: workflowCalls(revertedDoc),
      }),
    }),
    revertedDoc
      ? callWarnings(db, workflowId, c.get('organizationId'), revertedDoc)
      : Promise.resolve([]),
  ])
  const warnings = [...unreachable, ...(revertedDoc ? typedDollarWarnings(revertedDoc) : [])]
  // A new row is always written, or the unit failed whole.
  const newVersion = saved.version!
  const audited = workflowAudit(c, workflowId)
  await recordAudit(c, {
    event: 'version.revert',
    ...audited,
    facts: { ...audited.facts, version: targetVersion.version },
  })

  return c.json(
    {
      ...newVersion,
      graphHash: graphHash(newVersion.ir),
      ...(warnings.length > 0 && { warnings }),
    },
    201,
  )
})

versions.delete('/:workflowId/versions/:versionId', async (c) => {
  const db = c.get('db')
  const workflowId = c.req.param('workflowId')
  const versionId = c.req.param('versionId')

  // The rules ride in the DELETE itself; which one held it is read only when nothing went.
  const deleted = await db.deleteVersionIfAllowed(versionId, workflowId, KEPT_VERSIONS)
  if (deleted === null) {
    const version = await db.getVersionDeleteCheck(versionId, workflowId)
    if (!version) return c.json({ error: 'Not found' }, 404)
    if (version.locked) {
      return c.json(
        { error: 'This version is locked. Unlock it in the dashboard before you delete it.' },
        400,
      )
    }
    if (version.isCurrent) return c.json({ error: 'You can’t delete the current version.' }, 400)
    if (version.newerVersions < KEPT_VERSIONS) {
      return c.json(
        {
          error: `Keep the ${KEPT_VERSIONS} newest versions: they are what a bad deploy rolls back to`,
        },
        400,
      )
    }
    if (version.isLive)
      return c.json({ error: 'You can’t delete a version that is live or being deployed.' }, 400)
    // Whatever held it let go between the two statements.
    return c.json({ error: CHANGED_WHILE_DELETING }, 409)
  }
  const audited = workflowAudit(c, workflowId)
  await recordAudit(c, {
    event: 'version.delete',
    ...audited,
    facts: { ...audited.facts, version: deleted },
  })
  return c.json({ ok: true })
})
