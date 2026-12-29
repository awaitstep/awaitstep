import { wideWorkflow, workflowRowOf } from '../lib/workflow-row.js'
import { Hono } from 'hono'
import { z } from 'zod'
import { nanoid } from 'nanoid'
import {
  contentHash,
  type HandlerConversionResult,
  type WorkflowProvider,
} from '@awaitstep/codegen'
import {
  GENERATED_PATH_RULES,
  LIBRARY_BUNDLE_DIR,
  LIBRARY_MODULE_IMPORT_PREFIX,
  MAX_PROJECT_FILES,
  MAX_PROJECT_FILE_BYTES,
  MAX_PROJECT_TOTAL_BYTES,
  PACKAGE_MANIFEST_PATH,
  PROJECT_HANDLERS_PATH,
  PROJECT_FILE_EXTENSIONS,
  PROJECT_IMPORT_PREFIX,
  PROJECT_ROOT_CONFIG_FILES,
  findProjectPathCollision,
  hasHandlerModules,
  projectFileBytes,
  projectFilePathError,
  projectHandlerModules,
  validatePackageManifest,
} from '@awaitstep/ir'
import type {
  DatabaseAdapter,
  WorkflowFile,
  WorkflowFileSummary,
  WorkflowVersion,
  WorkflowScope,
} from '@awaitstep/db'
import { etag, requestedHash, retiredByDelete, toWorkflowFileRows } from '../lib/project-files.js'
import { graphHash } from '../lib/graph-hash.js'
import { newProjectFileProblems } from '../lib/source-check.js'
import { legacyTriggerCode, projectWriteRuleErrors } from '../lib/project-write-rules.js'
import { resolveProvider } from '../lib/provider-resolver.js'
import { accountDeploymentConfig } from '../lib/stored-deploy-config.js'
import { zValidator } from '../lib/validation.js'
import type { AppEnv } from '../types.js'
import { keptForTurn } from '../lib/assistant-call.js'

// Character cap only guards the parser; the exact UTF-8 byte cap is applied
// below so the limit agents see in GET /project is the one enforced.
const putFileSchema = z.object({
  source: z.string().max(MAX_PROJECT_FILE_BYTES),
})

/** What an agent needs to know before writing: where it may write, how to import, how much. */
const CONVENTIONS = {
  importPrefix: PROJECT_IMPORT_PREFIX,
  generated: GENERATED_PATH_RULES,
  rootConfigFiles: PROJECT_ROOT_CONFIG_FILES,
  extensions: PROJECT_FILE_EXTENSIONS,
  // Library modules are imported by slug and bundled under this folder at
  // their latest published version; the folder is not the workflow's to write.
  library: { importPrefix: LIBRARY_MODULE_IMPORT_PREFIX, bundleDir: `${LIBRARY_BUNDLE_DIR}/` },
  limits: {
    maxFiles: MAX_PROJECT_FILES,
    maxFileBytes: MAX_PROJECT_FILE_BYTES,
    maxTotalBytes: MAX_PROJECT_TOTAL_BYTES,
  },
}

export const projectFiles = new Hono<AppEnv>()

/** Why a file of `size` at `path` does not fit beside `files`, if it does not. */
function capError(files: WorkflowFileSummary[], path: string, size: number): string | null {
  const others = files.filter((f) => f.path !== path)
  // The count stops a new file only: a stored one is replaced where it is.
  if (others.length === files.length && files.length >= MAX_PROJECT_FILES) {
    return `Maximum ${MAX_PROJECT_FILES} project files`
  }
  const total = others.reduce((sum, f) => sum + f.size, 0) + size
  return total > MAX_PROJECT_TOTAL_BYTES
    ? `Project files would exceed ${MAX_PROJECT_TOTAL_BYTES} bytes`
    : null
}

function summarize(file: WorkflowFileSummary) {
  return { path: file.path, hash: file.hash, size: file.size, updatedAt: file.updatedAt }
}

/**
 * The current version row, or null when the workflow has none yet. Read
 * once per request and passed on: the source mode and the legacy
 * trigger-code lookup are both questions about this same row.
 */
function currentVersion(
  db: DatabaseAdapter,
  workflow: WorkflowScope,
): Promise<WorkflowVersion | null> {
  if (!workflow.currentVersionId) return Promise.resolve(null)
  return db.getWorkflowVersion(workflow.id, workflow.currentVersionId)
}

/**
 * The project's file tree with content hashes plus the conventions: what an
 * agent polls to know whether anything changed and where it may write. The
 * latest version's identity rides along so the same poll notices a canvas
 * save (its graph hash moves) without reading the whole workflow.
 */
projectFiles.get('/:workflowId/project', async (c) => {
  const db = c.get('db')
  const workflow = c.get('workflow')
  if (!workflow) return c.json({ error: 'Not found' }, 404)

  const [files, latest] = await Promise.all([
    db.listWorkflowFileSummaries(workflow.id),
    db.getLatestVersion(workflow.id),
  ])
  return c.json({
    ...CONVENTIONS,
    files: files.map(summarize),
    version: latest ? { id: latest.id, graphHash: graphHash(latest.ir) } : null,
  })
})

projectFiles.get('/:workflowId/files/:path{.+}', async (c) => {
  const db = c.get('db')
  const workflow = c.get('workflow')
  if (!workflow) return c.json({ error: 'Not found' }, 404)

  const file = await db.getWorkflowFile(workflow.id, c.req.param('path'))
  if (!file) return c.json({ error: 'File not found' }, 404)
  c.header('ETag', etag(file.hash))
  return c.json({ ...summarize(file), source: file.source })
})

/**
 * Create or replace one project file. `If-Match` (a hash from a previous
 * read, or `*` for "must already exist") and `If-None-Match: *` ("must not
 * exist yet") make the write conditional so two writers — a person in the
 * IDE and an agent — cannot silently clobber each other; each precondition
 * is enforced inside the statement itself, and a failure is a 409 carrying
 * the current hash.
 */
projectFiles.put('/:workflowId/files/:path{.+}', zValidator('json', putFileSchema), async (c) => {
  const db = c.get('db')
  const workflow = c.get('workflow')
  if (!workflow) return c.json({ error: 'Not found' }, 404)

  const path = c.req.param('path')
  const pathError = projectFilePathError(path)
  if (pathError) {
    return c.json({ error: `Invalid project file path "${path}": ${pathError}` }, 422)
  }
  const { source } = c.req.valid('json')
  const expected = requestedHash(c.req.header('If-Match'))
  const mustCreate = c.req.header('If-None-Match') !== undefined
  if (mustCreate && expected !== null) {
    return c.json({ error: 'Send either If-Match or If-None-Match, not both' }, 400)
  }
  const size = projectFileBytes(source)
  if (size > MAX_PROJECT_FILE_BYTES) {
    return c.json({ error: `File exceeds ${MAX_PROJECT_FILE_BYTES} bytes` }, 422)
  }
  if (path === PACKAGE_MANIFEST_PATH) {
    const manifestErrors = validatePackageManifest(source)
    if (manifestErrors.length > 0) {
      return c.json({ error: 'Invalid package.json', details: manifestErrors }, 422)
    }
  }

  // One listing answers the count and total-size caps and the collision
  // check; the version row is what the handler write rules are judged
  // against.
  // The workflow's trigger-code setting is one of those rules' inputs: read beside them.
  const [existing, version, row] = await Promise.all([
    db.listWorkflowFileSummaries(workflow.id),
    currentVersion(db, workflow),
    wideWorkflow(c),
  ])
  if (!row) return c.json({ error: 'Not found' }, 404)

  const current = existing.find((f) => f.path === path) ?? null
  const collision = findProjectPathCollision(
    path,
    existing.map((f) => f.path),
  )
  if (collision) {
    return c.json({ error: `"${path}" would overwrite "${collision}" after compile` }, 422)
  }
  // The handler rules, from the same function the candidate checker calls —
  // one write is just the smallest change set.
  const writeErrors = await projectWriteRuleErrors({
    db,
    workflow: row,
    version,
    existing,
    changes: [{ path, source }],
  })
  if (writeErrors[0]) return c.json({ error: writeErrors[0].message }, 422)
  const overCap = capError(existing, path, size)
  if (overCap) return c.json({ error: overCap }, 422)

  // The caps were judged above on a list read before the write, for the
  // message; the write carries them itself, so two writers cannot pass them
  // together.
  const saved = await db.writeWorkflowFile({
    file: { id: nanoid(), workflowId: workflow.id, path, source, hash: contentHash(source), size },
    mode: mustCreate ? 'create' : expected === null ? 'put' : { replace: expected },
    limits: { maxFiles: MAX_PROJECT_FILES, maxTotalBytes: MAX_PROJECT_TOTAL_BYTES },
    ...keptForTurn(c),
  })
  if (!saved) {
    // One look at what is stored now says which rule refused it.
    const now = await db.listWorkflowFileSummaries(workflow.id)
    const latest = now.find((f) => f.path === path) ?? null
    const unmet = mustCreate
      ? latest
        ? 'File already exists'
        : null
      : expected === null
        ? null
        : !latest
          ? 'File does not exist'
          : expected !== '*' && latest.hash !== expected
            ? 'File changed since it was read'
            : null
    if (unmet) return c.json({ error: unmet, currentHash: latest?.hash ?? null }, 409)
    const capped = capError(now, path, size)
    if (capped) return c.json({ error: capped }, 422)
    // Whatever refused it is gone again: the caller reads and retries.
    return c.json(
      { error: 'File changed since it was read', currentHash: latest?.hash ?? null },
      409,
    )
  }
  c.header('ETag', etag(saved.hash))
  return c.json(summarize(saved), current ? 200 : 201)
})

/**
 * What converting the annotation file would produce. The source is the
 * stored handlers.ts, or the legacy trigger-code setting when the project
 * has no such file — the same precedence the generators apply.
 */
/** The workflow's chosen deploy provider, else the only provider this build knows. */
async function conversionAdapter(
  db: DatabaseAdapter,
  workflow: WorkflowScope,
): Promise<WorkflowProvider> {
  // The annotation model predates connections; a project with none still
  // converts through the build's default provider.
  if (typeof db.getChosenDeployProvider !== 'function') return resolveProvider()
  // One provider name, picked in the statement: no account's credentials are read for it.
  const provider = await db.getChosenDeployProvider(
    workflow.projectId,
    workflow.workspaceId ?? null,
  )
  return resolveProvider(provider ?? undefined)
}

async function planConversion(
  db: DatabaseAdapter,
  /** The provider lookup, in flight: read beside the plan's own reads. */
  provider: Promise<WorkflowProvider>,
  workflow: WorkflowScope,
  /**
   * The current version row, as a promise so this still runs in parallel
   * with the caller's other reads. Awaited only on the path that needs it —
   * a project with no stored handlers.ts, where the trigger code can only
   * be in the setting or inline in that version's IR.
   */
  version?: Promise<WorkflowVersion | null>,
): Promise<
  | { error: string; status: 404 | 409 | 422 | 501 }
  | {
      stored: WorkflowFile | null
      origin: 'file' | 'setting' | 'version'
      conversion: HandlerConversionResult
      /** The workflow's legacy `deployConfig`, what an account with no settings stored deploys with. */
      deployConfig: string | null
    }
> {
  // The files, and the trigger-code setting a project without handlers.ts converts from.
  const [adapter, existing, row] = await Promise.all([
    provider,
    db.listWorkflowFiles(workflow.id),
    workflowRowOf(db, workflow),
  ])
  const convert = adapter.convertHandlers?.bind(adapter)
  if (!convert) {
    return { error: `The ${adapter.name} provider has no annotation model to convert`, status: 501 }
  }
  if (!row) return { error: 'Not found', status: 404 }
  if (hasHandlerModules(projectHandlerModules(existing))) {
    return { error: 'The project already uses handler modules', status: 409 }
  }
  const stored = existing.find((f) => f.path === PROJECT_HANDLERS_PATH) ?? null
  const legacy = stored
    ? ({ source: stored.source, origin: 'file' } as const)
    : await legacyTriggerCode(db, row, version ? await version : undefined)
  if (!legacy) {
    return { error: 'Nothing to convert: no handlers.ts and no trigger code', status: 404 }
  }
  let conversion: HandlerConversionResult
  try {
    conversion = convert(legacy.source, workflow.kind === 'script' ? 'script' : 'workflow')
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err)
    return { error: `handlers.ts couldn’t be parsed: ${message}`, status: 422 }
  }
  if (conversion.files.length === 0) {
    return { error: 'handlers.ts declares no handlers to convert', status: 422 }
  }
  // Only what the conversion itself would break. A file already in the
  // project that breaks a current rule — imported before the rule, or
  // seeded by an older client — is not a reason to refuse a conversion
  // that does not touch it; the save and the deploy report it anyway.
  const files = ({ path, source }: { path: string; source: string }) => ({ path, source })
  const problems = newProjectFileProblems(
    existing.map(files),
    [...existing.filter((f) => f !== stored), ...conversion.files].map(files),
    conversion.files.map((f) => f.path),
  )
  if (problems.length > 0) {
    return { error: `Conversion would break a project rule: ${problems[0]!.message}`, status: 422 }
  }
  return { stored, origin: legacy.origin, conversion, deployConfig: row.deployConfig ?? null }
}

projectFiles.get('/:workflowId/project/convert-handlers', async (c) => {
  const db = c.get('db')
  const workflow = c.get('workflow')
  if (!workflow) return c.json({ error: 'Not found' }, 404)
  const plan = await planConversion(db, conversionAdapter(db, workflow), workflow)
  if ('error' in plan) return c.json({ error: plan.error }, plan.status)
  return c.json({
    source: plan.origin,
    paths: plan.conversion.files.map((f) => f.path),
    declarations: plan.conversion.declarations,
  })
})

/**
 * The conversion itself, in one request and one unit, so a project is never
 * left half converted: the deployment configs the declarations fold into,
 * every module, and the removal of the annotation file are written
 * together, each only while the file still holds the hash the plan read
 * (which is the `If-Match` hash when one is given). If it moved meanwhile
 * nothing is written, so the project never holds both models.
 *
 * The legacy trigger-code setting is left alone: versions saved before the
 * conversion still deploy from it, while the current version uses the
 * modules (which take precedence everywhere) and `GET /full` reports the
 * setting as retired.
 */
projectFiles.post('/:workflowId/project/convert-handlers', async (c) => {
  const db = c.get('db')
  const workflow = c.get('workflow')
  if (!workflow) return c.json({ error: 'Not found' }, 404)
  // One read of the version row: the legacy trigger-code lookup inside the
  // plan is what needs it, and handing the promise over keeps it in flight
  // beside the provider lookup and the deployment-config read.
  const providerRead = conversionAdapter(db, workflow)
  const versionRead = currentVersion(db, workflow)
  const [plan, deploymentConfigs, adapter, live] = await Promise.all([
    planConversion(db, providerRead, workflow, versionRead),
    db.listDeploymentConfigsByWorkflow(workflow.id),
    providerRead,
    // Settings are kept for an account the project dropped too: it may be added again.
    db.listItemRunTargets(workflow.id, { dropped: true }),
  ])
  if ('error' in plan) return c.json({ error: plan.error }, plan.status)
  const { stored, conversion } = plan

  const expected = requestedHash(c.req.header('If-Match'))
  if (expected !== null && expected !== '*' && stored?.hash !== expected) {
    return c.json(
      { error: 'handlers.ts changed since it was read', currentHash: stored?.hash ?? null },
      409,
    )
  }

  const apply = adapter.applyHandlerDeclarations?.bind(adapter)
  // The declarations go over what a deploy to each account reads now: its
  // saved settings, else the legacy route. Both are the schema's already, and
  // the parser checked the declarations, so the result is too.
  const fold = (stored: string | null): string | null => {
    if (!apply) return null
    const current = accountDeploymentConfig(adapter, stored, plan.deployConfig) ?? {}
    const next = apply(current, conversion.declarations)
    return next === current ? null : JSON.stringify(next)
  }
  const configs = deploymentConfigs.flatMap((row) => {
    const config = fold(row.config)
    return config ? [{ id: row.id, config }] : []
  })
  // An account the workflow is live on may have no settings stored: a deploy
  // keeps its own only when asked. Its next deploy needs the declarations too.
  const storedOn = new Set(deploymentConfigs.map((row) => row.connectionId))
  const seeds = live.flatMap((target) => {
    if (storedOn.has(target.accountId) || target.provider !== adapter.name) return []
    const config = fold(null)
    return config
      ? [{ id: nanoid(), connectionId: target.accountId, provider: target.provider, config }]
      : []
  })

  const files = await db.convertWorkflowHandlers({
    workflowId: workflow.id,
    ...(stored && { replaces: { path: PROJECT_HANDLERS_PATH, hash: stored.hash } }),
    files: toWorkflowFileRows(workflow.id, conversion.files),
    configs,
    seeds,
  })
  if (!files) {
    return c.json(
      {
        error:
          'handlers.ts changed during the conversion, so nothing was converted. Read it again and retry.',
        currentHash: await db.getWorkflowFileHash(workflow.id, PROJECT_HANDLERS_PATH),
      },
      409,
    )
  }

  return c.json({
    source: plan.origin,
    files: files.map(summarize),
    declarations: conversion.declarations,
    deploymentConfigUpdated: configs.length + seeds.length > 0,
  })
})

projectFiles.delete('/:workflowId/files/:path{.+}', async (c) => {
  const db = c.get('db')
  const workflow = c.get('workflow')
  if (!workflow) return c.json({ error: 'Not found' }, 404)

  const path = c.req.param('path')
  // The rules a stored file is held to (as a stored snapshot is validated):
  // a path no file could ever have answers 422. A file stored before a
  // folder was reserved (`steps/`, `awaitstep/`, `modules/`) stays deletable,
  // which is what a deploy that refuses it asks for.
  const pathError = projectFilePathError(path, { stored: true })
  if (pathError) {
    return c.json({ error: `Invalid project file path "${path}": ${pathError}` }, 422)
  }
  const expected = requestedHash(c.req.header('If-Match'))
  // The hash rides in the DELETE's own WHERE clause, and the setting the
  // file stood in for is cleared in the same unit. Only a miss needs a
  // second look, at the hash alone, to tell "gone" from "changed".
  const retire = retiredByDelete(path)
  const removed = await db.deleteWorkflowFile({
    workflowId: workflow.id,
    path,
    ...(expected !== null && expected !== '*' && { expectedHash: expected }),
    ...(retire && { retire }),
    ...keptForTurn(c),
  })
  if (removed) return c.body(null, 204)

  const currentHash = await db.getWorkflowFileHash(workflow.id, path)
  if (currentHash === null) return c.json({ error: 'File not found' }, 404)
  return c.json({ error: 'File changed since it was read', currentHash }, 409)
})
