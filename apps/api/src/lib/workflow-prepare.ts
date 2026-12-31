import type {
  WorkflowProvider,
  DiagnosticSource,
  GeneratedBundle,
  ProviderConfig,
  RuntimeRequirement,
  SourceDiagnostic,
} from '@awaitstep/codegen'
import { NO_VERSION_MESSAGE } from './blank-source.js'
import { unreachableCalls } from './call-reach.js'
import {
  GenerateInputError,
  nestedStepProblem,
  generatedCodeProblems,
  bundleCodeFiles,
  callsTrigger,
  handlerScheduleProblem,
  bundleDeployFiles,
  bundlePackageManifest,
  checkRequirements,
  collectRuntimeRequirements,
  formatUnsupportedRequirements,
  expressionDiagnostics,
  generateUniversalFunctionBundle,
  generateUniversalWorkflowBundle,
  mergeRequirements,
} from '@awaitstep/codegen'
import { collectCompileErrors } from '@awaitstep/codegen/transpile'
import type { ArtifactIR, NodeDefinition, ProjectFile, WorkflowTrigger } from '@awaitstep/ir'
import {
  CUSTOM_NODE_TYPE_PREFIX,
  PROJECT_HANDLERS_PATH,
  TRIGGER_DEPENDENCIES,
  configFields,
  isBuiltinNodeType,
  loadArtifact,
  invalidOptionFields,
  missingRequiredFields,
  durationFieldProblems,
  parsePackageManifest,
  projectHandlerModules,
  triggerDependencyProblem,
} from '@awaitstep/ir'
import type {
  DatabaseAdapter,
  DeploymentLibraryVersion,
  WorkflowScope,
  WorkflowVersion,
} from '@awaitstep/db'
import { workflowRowOf } from './workflow-row.js'
import type { AppNodeRegistry } from './node-registry.js'
import { createMergedNodeRegistry } from './node-registry.js'
import { providerRunsAs, resolveProvider, validateNodesForProvider } from './provider-resolver.js'
import { collectNodeDependencies } from './dependencies.js'
import { dependenciesWithLibrary, validateWithLibrary } from './library-prepare.js'
import { foldLibrary, type BundledLibraryModule } from './library-fold.js'
import { placeOf, resolveAndValidateEnvVars } from './env-resolve.js'
import {
  TOO_COMPLEX,
  escapeMessage,
  escapingImports,
  unresolvedAppImports,
} from './import-check.js'
import { graphHash } from './graph-hash.js'
import { foldProjectFiles, foldProjectHandlers, foldWorkflowRuntime } from './runtime-fold.js'
import { reconcileTriggerEntries } from './trigger-entry-files.js'
import { withTriggerSchedules } from './schedule-config.js'
import { kindMismatch, withItemKind } from './kind-lock.js'

export interface WorkflowContext {
  adapter: WorkflowProvider
  bundle: GeneratedBundle
  ir: ArtifactIR
  versionId: string
  /** The stored graph's hash: what a save changes even when the version id stays. */
  graphHash: string
  /** The version's number, for the audit log's "Lead enrichment v12". */
  versionNumber: number
  nodeRegistry: AppNodeRegistry
  envVars?: Record<string, { value: string; isSecret: boolean }>
  dependencies?: Record<string, string>
  /**
   * Everything wrong with the workflow that this prepare chose not to fail
   * on. Always empty in `'deploy'`, which returns an error instead, and the
   * full picture in `'read'`, which has to open the workspace before the user
   * can fix what is wrong with it.
   */
  diagnostics: PrepareDiagnostic[]
  /**
   * What the workflow needs beyond pure orchestration: provider-scoped
   * primitive imports and the resource bindings it declares or implies.
   * Returned as data so a client can show the constraint before a deploy.
   */
  requirements: RuntimeRequirement[]
  /**
   * Which checks actually ran, in the order they ran. An empty
   * `diagnostics` only means "nothing found" for the checks listed here, so
   * a caller reporting one has to report the other — silence about a check
   * that never happened is how a passing check becomes a failing deploy.
   */
  checked: DiagnosticSource[]
  /**
   * The project-file rows (path and hash) this prepare loaded, so a caller
   * that needs to record what a build was made from does not query again.
   * Empty for an older version (it folds its snapshot) and when the caller
   * supplied `projectFiles` to overlay.
   */
  projectFileRows: readonly { path: string; hash: string }[]
  /** The library versions the bundle carries, which a deployment records. */
  library: DeploymentLibraryVersion[]
  /** Bundle paths that are library code folded in, never the workflow's own files. */
  libraryPaths: readonly string[]
  /** The library modules folded in, which the source view labels. */
  libraryModules: BundledLibraryModule[]
}

/** An import of the Trigger node's generated module, static or dynamic. */

/**
 * One finding about a workflow. The shape lives in `@awaitstep/codegen` so
 * the API, the web client and the IDE's problem list cannot drift apart —
 * the data crosses between them as JSON, where nothing would catch it.
 */
export type PrepareDiagnostic = SourceDiagnostic

/**
 * How strict a prepare is.
 * - `'deploy'` — everything must hold: env values resolve, the IR validates,
 *   the bundle compiles. Anything less cannot ship.
 * - `'read'`  — nothing is fatal that still leaves a bundle to show; the
 *   problems come back as diagnostics.
 */
export type PrepareMode = 'deploy' | 'read'

export interface WorkflowPrepareError {
  error: string
  status: number
  details?: unknown
  /** Issues collected before the failure, when there were any. */
  diagnostics?: PrepareDiagnostic[]
  /**
   * What the workflow needs beyond orchestration, when it was computed before
   * the failure. A read that cannot generate still reports this, so a client
   * can tell the workflow is provider-specific.
   */
  requirements?: RuntimeRequirement[]
  /** Which checks ran before the failure. */
  checked?: DiagnosticSource[]
  /**
   * True when this is a fact about the workflow rather than a reason the
   * prepare could not run — an IR that fails its schema, a graph no bundle
   * can be generated from. A strict caller refuses either way; a caller
   * whose job is to *report* answers with the findings instead of an error,
   * because "your graph has a cycle" is the answer, not a malfunction.
   */
  finding?: boolean
}

export interface WorkflowPrepareInput {
  db: DatabaseAdapter
  /**
   * The request's workflow. The columns its scope leaves unread (variables,
   * trigger code, dependencies) are read here, beside the version; a caller
   * that already holds the whole row passes that and nothing is read twice.
   */
  workflow: WorkflowScope
  organizationId: string
  projectId: string
  nodeRegistry?: AppNodeRegistry
  /**
   * A custom or marketplace node's required field left empty: `'refuse'`
   * (the default, for a deploy) fails a strict prepare; `'allow'` lets a
   * test or local run go on, as the editors only warn.
   */
  emptyRequiredFields?: 'refuse' | 'allow'
  /** The code is built to run in a test session: generation is told so (`ProviderConfig.options`). */
  testSession?: boolean
  versionId?: string
  /** Pre-fetched version row — skips the lookup (must match versionId). */
  version?: WorkflowVersion
  provider?: string
  /** The deploy's connection, beside its `provider`: whether a call may name an unknown Worker. */
  connectionId?: string
  /**
   * Project files to fold instead of the stored rows — how a candidate
   * overlay reaches a version without being written first. Only the current
   * version folds the table at all (older ones use their snapshot), so this
   * is ignored for any other version; the caller decides whether an overlay
   * is allowed at all.
   */
  projectFiles?: readonly ProjectFile[]
  /**
   * Build from the files the version itself holds, even when it is the
   * current one: what a deploy does, so the version it records is the code
   * that went out. The live table is neither read nor written.
   */
  ownFiles?: boolean
  /**
   * The resolved deployment config, when the caller has one. Generation reads
   * what it bakes into the code — for Cloudflare, the retention constant
   * `WORKFLOW.create()` passes — so a deploy has to hand it over, or the
   * bundle this returns is not the bundle that would ship. A read has no
   * config to resolve and generates the provider's defaults.
   */
  deploymentConfig?: unknown
  /** What the deploy itself adds to the env; wins over a variable of the same name. */
  deployEnv?: NonNullable<ProviderConfig['envVars']>
  /**
   * How strict to be. Defaults to `'deploy'`, where every env var the
   * workflow references must resolve to a value. A read-only view of the
   * source (the code workspace) needs the names only, which come from the
   * IR; missing values are not an error there.
   */
  mode?: PrepareMode
  /**
   * Generate the provider-neutral presentation bundle (IDE, source view)
   * instead of the deploy bundle. Provider entries and platform adapters are
   * deploy artifacts and never reach this view.
   */
  presentation?: boolean
  /**
   * Refuse once the fold shows the bundle reaches an item the project owns.
   * The source read sets this for a workspace key, which cannot read the
   * project's Library: the answer cannot drop that item's code (a custom
   * node's template is generated into the workflow's own files), so it
   * refuses instead of answering with a partial bundle.
   */
  refuseProjectLibrary?: boolean
}

export async function prepareWorkflow(
  input: WorkflowPrepareInput,
): Promise<WorkflowContext | WorkflowPrepareError> {
  const { db, organizationId } = input
  const scope = input.workflow
  const mode: PrepareMode = input.mode ?? 'deploy'
  const lenient = mode === 'read'
  const diagnostics: PrepareDiagnostic[] = []
  const checked: DiagnosticSource[] = []

  const versionId = input.version?.id ?? input.versionId ?? scope.currentVersionId
  if (!versionId) return { error: NO_VERSION_MESSAGE, status: 400 }

  // Only the current version reads the live project-file table; older
  // versions build from their snapshot, so their rows are never fetched, and
  // so does a caller that asked for the version's own files (a deploy).
  const liveFiles = versionId === scope.currentVersionId && !input.ownFiles
  const [version, loadedFiles, workflow] = await Promise.all([
    input.version ?? db.getWorkflowVersion(scope.id, versionId),
    input.projectFiles ? [] : liveFiles ? db.listWorkflowFiles(scope.id) : [],
    workflowRowOf(db, scope),
  ])
  let projectFiles = input.projectFiles ?? loadedFiles
  // Deleted since the request's scope was read.
  if (!workflow) return { error: 'Workflow not found', status: 404 }
  if (!version || version.workflowId !== workflow.id) {
    return { error: 'Version not found', status: 404 }
  }

  // Schema-invalid stored rows keep the pre-existing 400 semantics (they were
  // previously caught by adapter.validate) so monitoring doesn't see a 5xx.
  checked.push('ir')
  const loaded = loadArtifact(version.ir)
  if (!loaded.ok) {
    return {
      error: 'IR validation failed',
      status: 400,
      details: loaded.errors,
      checked,
      finding: true,
      diagnostics: loaded.errors.map((error) => ({
        source: 'ir' as const,
        message: error.message,
        ...(error.nodeId && { nodeId: error.nodeId }),
      })),
    }
  }
  // A stored document with no kind (saved before the field existed) is the
  // item's; one that declares the other kind is not built as it.
  let ir: ArtifactIR = withItemKind(loaded.value, workflow.kind)
  const wrongKind = kindMismatch(ir, workflow.kind)
  if (wrongKind.length > 0) {
    return {
      error: 'IR validation failed',
      status: 400,
      details: wrongKind,
      checked,
      finding: true,
      diagnostics: wrongKind.map((error) => ({ source: 'ir' as const, message: error.message })),
    }
  }
  // A run (not a read) of the live files brings the Trigger node's entry
  // files in line first, as a save would have.
  if (!lenient && !input.projectFiles && liveFiles) {
    projectFiles = await reconcileTriggerEntries(db, {
      workflowId: workflow.id,
      version,
      ir,
      files: loadedFiles,
      legacyTriggerCode: !!ir.runtime?.triggerCode || !!workflow.triggerCode?.trim(),
    })
  }
  // Fold the legacy workflow columns into ir.runtime — from here on the IR is
  // the single self-contained description (trigger code, deps, env, bindings).
  ir = foldWorkflowRuntime(ir, workflow)
  // The current version reads the live project-file table; older versions,
  // and a build from the version's own files, fold the snapshot it was saved with.
  ir = foldProjectHandlers(foldProjectFiles(ir, projectFiles, { useSnapshot: !liveFiles }))

  // Installed marketplace nodes, the Library and what the workflow's calls
  // reach are read together: none depends on another (the Library adds
  // files, never nodes, and a call is a node). The Library folds the latest
  // published version of every module and custom node the workflow reaches;
  // the workflow's own files stay what is validated against the project-file
  // rules. The reach is judged further down, after the Library's and the
  // names' findings, so the order of refusals is as it was.
  const ownIr = ir
  const nodeTypesInIR = new Set(ir.nodes.map((n) => n.type))
  const missingFromBuiltin = [...nodeTypesInIR].filter(
    (t) => !t.startsWith(CUSTOM_NODE_TYPE_PREFIX) && !input.nodeRegistry?.registry.get(t),
  )
  const [installedNodes, libraryFold, outOfReach] = await Promise.all([
    // Only the installed nodes this workflow uses, named in the statement.
    db.listInstalledNodeBundles(organizationId, missingFromBuiltin),
    foldLibrary(db, { projectId: workflow.projectId, workspaceId: workflow.workspaceId }, ir),
    unreachableCalls(
      db,
      workflow.id,
      organizationId,
      ownIr,
      input.provider ? { provider: input.provider, connectionId: input.connectionId } : undefined,
    ),
  ])
  checked.push('library')
  if (input.refuseProjectLibrary && libraryFold.projectItemCount > 0) {
    const items =
      libraryFold.projectItemCount === 1
        ? '1 Library item'
        : `${libraryFold.projectItemCount} Library items`
    // Before any diagnostic or generation error: those can be derived from
    // the project's Library code, which this caller must not see.
    return {
      error: `A workspace key can’t read this workflow’s source: it uses ${items} from the project`,
      status: 403,
    }
  }
  if (libraryFold.diagnostics.length > 0) {
    if (!lenient) {
      const [first, ...rest] = libraryFold.diagnostics
      return {
        error: first!.message,
        status: 400,
        ...(rest.length > 0 && { details: libraryFold.diagnostics }),
        diagnostics: libraryFold.diagnostics,
        checked,
        finding: true,
      }
    }
    diagnostics.push(...libraryFold.diagnostics)
  }
  ir = libraryFold.ir
  const nodeRegistry = createMergedNodeRegistry(
    input.nodeRegistry,
    installedNodes,
    libraryFold.customNodes,
  )

  // A node type nothing installed knows: generation would stop on it with an
  // error that names no node. Each one is named, so Code can send the person
  // to the canvas to install it. A read carries on so its other findings show
  // too (generation then fails and returns them all); anything that would
  // run the workflow refuses here. A removed Race node has its own refusal.
  checked.push('node')
  const notInstalled = notInstalledNodeFindings(ir, nodeRegistry)
  if (notInstalled.length > 0) {
    diagnostics.push(...notInstalled)
    if (!lenient) {
      return {
        error:
          notInstalled.length === 1
            ? notInstalled[0]!.message
            : `${notInstalled.length} nodes aren’t installed in this organization`,
        status: 422,
        ...(notInstalled.length > 1 && { details: notInstalled }),
        diagnostics,
        checked,
        finding: true,
      }
    }
  }

  // A workflow name that the generated code also binds — a loop item hiding a
  // step inside it, inline code declaring `step` — breaks the generated file
  // with an error that doesn't say why; refuse it here with one that does.
  // So is a step whose code calls `step`: one saved while a step was still
  // handed it would fail at run time, on `undefined`. And so is a node joined
  // to paths inside a loop or a branch that the generated code would run
  // after the container instead: the run would go wrong without an error.
  // A save refuses the same graphs (`generatedCodeProblems`); here it is asked
  // again of the graph as the Library fold left it, and of versions stored
  // before a save asked.
  const nameClashes: PrepareDiagnostic[] = [
    ...generatedCodeProblems(ir),
    ...ir.nodes.flatMap((node) => {
      const message = nestedStepProblem(node)
      return message ? [{ nodeId: node.id, message }] : []
    }),
  ].map((problem) => ({
    source: 'ir',
    message: problem.message,
    ...(problem.nodeId && { nodeId: problem.nodeId }),
  }))
  if (nameClashes.length > 0) {
    if (!lenient) {
      const [first, ...rest] = nameClashes
      return {
        error: first!.message,
        status: 400,
        ...(rest.length > 0 && { details: nameClashes }),
        diagnostics: nameClashes,
        checked,
        finding: true,
      }
    }
    diagnostics.push(...nameClashes)
  }

  // What it calls must be within its reach: a save only warned of it.
  const unreachable: PrepareDiagnostic[] = outOfReach.map(({ nodeId, message }) => ({
    source: 'ir',
    message,
    nodeId,
  }))
  if (unreachable.length > 0) {
    if (!lenient) {
      const [first, ...rest] = unreachable
      return {
        error: first!.message,
        status: 400,
        ...(rest.length > 0 && { details: unreachable }),
        diagnostics: unreachable,
        checked,
        finding: true,
      }
    }
    diagnostics.push(...unreachable)
  }

  // A custom or marketplace node's required fields: the editors warn while
  // they're filled in; nothing ships with one empty.
  const unfilled = requiredFieldProblems(ir, (type) => nodeRegistry.registry.get(type))
  if (unfilled.length > 0) {
    if (!lenient && input.emptyRequiredFields !== 'allow') {
      const [first, ...rest] = unfilled
      return {
        error: first!.message,
        status: 400,
        ...(rest.length > 0 && { details: unfilled }),
        diagnostics: unfilled,
        checked,
        finding: true,
      }
    }
    if (lenient) diagnostics.push(...unfilled)
  }

  // A custom node's durations are written as the canvas writes them: its code hands them on as
  // they are, and a platform reads "5 min" as five milliseconds. Never waved through.
  const durations = durationProblems(ir, (type) => nodeRegistry.registry.get(type))
  if (durations.length > 0) {
    if (!lenient) {
      const [first, ...rest] = durations
      return {
        error: first!.message,
        status: 400,
        ...(rest.length > 0 && { details: durations }),
        diagnostics: durations,
        checked,
        finding: true,
      }
    }
    diagnostics.push(...durations)
  }

  // The artifact can name its runtime itself, which is what lets a canvas or
  // local test work with no deployment connection. A caller that names a
  // provider (a deploy's connection) must agree with it, or be a provider
  // that runs what was written for the one the artifact names.
  const stated = ir.runtime?.provider
  const agrees =
    !stated ||
    !input.provider ||
    stated === input.provider ||
    providerRunsAs(input.provider, stated)
  if (!agrees) {
    return {
      error: `This workflow targets ${stated}, but this account uses ${input.provider}`,
      status: 400,
      finding: true,
      checked,
    }
  }
  const targetProvider = input.provider ?? stated

  let adapter
  try {
    adapter = resolveProvider(targetProvider, {
      templateResolver: nodeRegistry.templateResolver,
    })
  } catch (error) {
    return {
      error: error instanceof Error ? error.message : 'Unsupported provider',
      status: 400,
      finding: true,
      checked,
    }
  }

  // What the workflow needs beyond pure orchestration. Computed before any
  // validation so a read that fails early can still tell a client whether the
  // workflow is provider-specific.
  const presentation = input.presentation === true
  const requirements = mergeRequirements(
    collectRuntimeRequirements(ir),
    presentation ? [] : (adapter.requirements?.(ir) ?? []),
  )

  // Validate IR
  const validation = validateWithLibrary(adapter, ownIr, ir)
  if (!validation.ok) {
    if (!lenient) {
      return {
        error: 'IR validation failed',
        status: 400,
        details: validation.errors,
        requirements,
      }
    }
    for (const error of validation.errors) {
      diagnostics.push({
        source: 'ir',
        message: error.message,
        ...(error.nodeId && { nodeId: error.nodeId }),
      })
    }
  }

  // A `{{ … }}` that isn't a valid expression ships as literal text, and one
  // naming a missing or later step fails at run time: the editors refuse
  // both, and nothing deploys with one.
  const badExpressions: PrepareDiagnostic[] = expressionDiagnostics(ir, (type) =>
    nodeRegistry.registry.get(type),
  )
  // Judged only on a graph that validates: on a cycle every ref reads as
  // "runs after", which would hide the real error.
  if (validation.ok && badExpressions.length > 0) {
    if (!lenient) {
      const [first, ...rest] = badExpressions
      return {
        error: first!.message,
        status: 400,
        ...(rest.length > 0 && { details: badExpressions }),
        diagnostics: badExpressions,
        checked,
        finding: true,
      }
    }
    diagnostics.push(...badExpressions)
  }

  checked.push('provider')
  if (!presentation) {
    const nodeCheck = validateNodesForProvider(
      ir,
      adapter.name,
      (type) => nodeRegistry.registry.get(type)?.providers,
      adapter.nodeProviders,
    )
    if (!nodeCheck.valid) {
      const names = nodeCheck.unsupportedNodes.map((node) => node.name)
      // Unsupported nodes still generate something worth looking at, so a read
      // reports them rather than refusing to open the workspace — one
      // diagnostic per node, each carrying the id, because a client marks the
      // node and names are not unique.
      if (!lenient) {
        return {
          error: `Nodes not supported by this provider: ${names.join(', ')}`,
          status: 400,
          requirements,
        }
      }
      for (const node of nodeCheck.unsupportedNodes) {
        diagnostics.push({
          source: 'provider',
          message: `Node "${node.name}" is not supported by this provider`,
          nodeId: node.id,
        })
      }
    }
  }

  // Capability check: a workflow that imports a provider's primitives, or
  // needs a binding kind the target cannot supply, cannot run there. This
  // runs before generation so a deploy is refused with the reason rather
  // than building an artifact that was never going to work.
  const unsupported = checkRequirements(requirements, adapter)
  if (unsupported.length > 0) {
    if (!lenient) {
      return {
        error: formatUnsupportedRequirements(adapter.name, unsupported),
        status: 400,
        details: { requirements, unsupported },
      }
    }
    for (const { requirement, reason } of unsupported) {
      diagnostics.push({
        source: 'provider',
        message: `${requirement.label} can’t run on ${adapter.name}: ${reason}`,
        ...(requirement.nodeId && { nodeId: requirement.nodeId }),
      })
    }
  }

  // Resolve env vars against the workflow's place: its workspace, then its
  // project, then the organization (B4).
  checked.push('env')
  const envResult = await resolveAndValidateEnvVars(
    db,
    placeOf(organizationId, workflow),
    workflow,
    ir,
    nodeRegistry,
  )
  if (envResult.error) {
    if (!lenient) return { error: envResult.error, status: 400 }
    // A read used to drop this silently, so a check could call a workflow
    // healthy and the deploy then refuse it on a missing secret — the
    // likeliest "it passed, then it failed" surprise. The message names
    // variables, never values.
    diagnostics.push({ source: 'env', message: envResult.error })
  }
  // A binding and a variable of one name would both be `env.<name>`.
  const envClashes = adapter.bindingEnvConflicts?.(ir, Object.keys(envResult.envVars ?? {})) ?? []
  if (envClashes.length > 0) {
    if (!lenient) return { error: envClashes.join('; '), status: 400 }
    for (const message of envClashes) diagnostics.push({ source: 'env', message })
  }

  // Source resolution: the bundle is always generated from the IR. Config
  // artifacts (wrangler.json, bindings) derive from IR declarations at
  // deploy time regardless of mode.
  //
  // Everything generation reads goes in here, so this bundle is the one that
  // ships: a deploy used to generate a second time with its deployment config
  // attached, which meant the code the compile gate below checked was not the
  // code that was uploaded. Credentials are not among generation's inputs —
  // only the deploy itself needs them.
  let bundle: GeneratedBundle
  const triggerCode = ir.runtime?.triggerCode
  // A test session fires the Trigger node's schedules when asked to, so its
  // code carries their table (each one's params) as a deploy's does.
  // A provider with no schedule setting gets no config at all, as before.
  const sessionSchedules =
    input.testSession && adapter.capabilities?.scheduleConfigKey
      ? (ir.trigger?.schedules ?? [])
      : []
  const deploymentConfig =
    input.deploymentConfig ??
    (sessionSchedules.length > 0 ? withTriggerSchedules({}, adapter, sessionSchedules) : undefined)
  const generateConfig: ProviderConfig = {
    provider: adapter.name,
    credentials: {},
    ...((envResult.envVars || input.deployEnv) && {
      envVars: { ...envResult.envVars, ...input.deployEnv },
    }),
    options: {
      ...(triggerCode && { triggerCode }),
      ...(deploymentConfig !== undefined && { deploymentConfig }),
      ...(input.testSession && { testSession: true }),
    },
  }
  // Bundle invariants (path collisions, reserved names) are a 422 the
  // caller can act on, not a 500 that repeats on every deploy.
  try {
    bundle = input.presentation
      ? ir.kind === 'script'
        ? generateUniversalFunctionBundle(ir, {
            templateResolver: nodeRegistry.templateResolver,
            envVarNames: Object.keys(envResult.envVars ?? {}),
            envBindings: adapter.envBindings?.(ir),
          })
        : generateUniversalWorkflowBundle(ir, {
            templateResolver: nodeRegistry.templateResolver,
            envVarNames: Object.keys(envResult.envVars ?? {}),
            envBindings: adapter.envBindings?.(ir),
          })
      : adapter.generate(ir, generateConfig)
  } catch (err) {
    // Only a failure the generator blames on its input is a fact about the
    // workflow. Anything else is a bug in the generator, and has to look
    // like one: reported as a 500 and logged, never as "something is wrong
    // with your workflow" — an agent would go looking in its own files,
    // and nobody would ever see the exception.
    if (!(err instanceof GenerateInputError)) throw err
    // Nothing to show without a bundle, but whatever the IR was already
    // flagged for travels with the failure — generation usually fails
    // *because* of it, and "graph contains a cycle" alone reads as if the
    // code were the problem. The failure itself joins the list so a
    // caller reporting diagnostics alone never reports an empty list for
    // a workflow that could not be generated at all.
    // A node already named above (not installed) is not named twice.
    const known =
      err.nodeId !== undefined &&
      diagnostics.some((d) => d.source === err.source && d.nodeId === err.nodeId)
    if (!known) {
      diagnostics.push({
        source: err.source,
        message: err.message,
        ...(err.path && { path: err.path }),
        ...(err.nodeId && { nodeId: err.nodeId }),
      })
    }
    return {
      error: `Bundle validation failed: ${err.message}`,
      status: 422,
      diagnostics,
      requirements,
      checked,
      finding: true,
    }
  }

  // The neutral bundle Code shows lacks the provider's own modules
  // (`#awaitstep/cloudflare`): without them its imports read as unresolved.
  if (input.presentation) {
    const present = new Set(bundle.files.map((file) => file.path))
    const sources = [...bundle.files, ...(ir.runtime?.files ?? [])].map((file) => file.source)
    const extra = (adapter.providerModules?.(sources) ?? []).filter(
      (file) => !present.has(file.path),
    )
    if (extra.length > 0) bundle = { ...bundle, files: [...bundle.files, ...extra] }
  }

  // The modules folded in travel with the bundle, so every deployer maps
  // exactly those as `#modules/<slug>`, never a workflow file under modules/.
  if (libraryFold.moduleSlugs.length > 0) {
    bundle = { ...bundle, libraryModules: libraryFold.moduleSlugs }
  }

  // Dependencies: the bundle's own package.json is the source of truth —
  // the project's own manifest when it has one; the legacy dependencies
  // setting (folded into the runtime block) only applies when it does not.
  const manifestSource = bundlePackageManifest(bundle)
  const manifest = manifestSource ? parsePackageManifest(manifestSource) : null
  const workflowDeps = manifest ? (manifest.dependencies ?? {}) : (ir.runtime?.dependencies ?? {})
  // The Trigger node's validator ships zod beside the graph, as a node's own package would.
  const nodeDeps = {
    ...collectNodeDependencies(ir, nodeRegistry),
    ...(ir.trigger && TRIGGER_DEPENDENCIES),
  }
  const { dependencies, findings: libraryFindings } = dependenciesWithLibrary(
    workflowDeps,
    nodeDeps,
    libraryFold.dependencySources,
  )
  // Checked on the merged set: a library's zod would replace the validator's.
  const triggerProblem = ir.trigger ? triggerDependencyProblem(dependencies) : null
  const dependencyFindings = triggerProblem ? [triggerProblem, ...libraryFindings] : libraryFindings
  if (dependencyFindings.length > 0) {
    if (!lenient) {
      return {
        error: dependencyFindings[0]!,
        status: 400,
        ...(dependencyFindings.length > 1 && { details: dependencyFindings }),
        checked,
        finding: true,
      }
    }
    for (const message of dependencyFindings) diagnostics.push({ source: 'library', message })
  }

  // Catch syntax errors in user-authored code (step bodies, handlers, project
  // modules) before deploy/preview consumers act on the bundle. Without this
  // the sucrase exception bubbles up and surfaces as a generic 500. Each
  // error names its file: in a multi-file project "Unexpected token (16:21)"
  // on its own does not say where to look.
  const codeFiles = bundleCodeFiles(bundle)
  checked.push('compile')
  const compileErrors = await collectCompileErrors(codeFiles)
  if (compileErrors.length > 0) {
    if (!lenient) {
      const first = compileErrors[0]!
      return {
        error: `Compile error in ${first.path}: ${first.message}`,
        status: 422,
        ...(compileErrors.length > 1 && { details: compileErrors }),
      }
    }
    // A step's module is edited as `steps/<id>.ts` in Code and on the canvas,
    // so a compile error in one names its node: the editor opens the body
    // where the fix goes. The position in the message stays the module's.
    const nodeOfModule = stepNodesByModule(bundle)
    for (const error of compileErrors) {
      const nodeId = nodeOfModule.get(error.path)
      diagnostics.push({
        source: 'compile',
        message: error.message,
        path: error.path,
        ...(nodeId !== undefined && { nodeId }),
      })
    }
  }

  // A gate in every mode: an import that climbs out of the bundle would have
  // the bundler pack a file from the build host into the Worker. Refused
  // before any bundling path acts on it; reported, not refused, in a read.
  const escapes = escapingImports(codeFiles)
  if (escapes.length > 0 && !lenient) {
    const first = escapes[0]!
    return {
      error:
        first.specifier === TOO_COMPLEX
          ? `${first.path}: ${TOO_COMPLEX}`
          : `Import "${first.specifier}" in ${first.path} reaches outside the project`,
      status: 422,
      ...(escapes.length > 1 && {
        details: escapes.map((e) => ({ path: e.path, message: `"${e.specifier}"` })),
      }),
    }
  }

  // A handler written around the Trigger node, left behind when the node went:
  // `#awaitstep/trigger` is only generated while the node is there.
  const orphan = ir.trigger ? undefined : codeFiles.find((file) => callsTrigger(file.source))
  if (orphan) {
    const message = `${orphan.path} imports #awaitstep/trigger, but this workflow has no Trigger node. Add the node back, or change the file.`
    if (!lenient) return { error: message, status: 422 }
    diagnostics.push({ source: 'import', message, path: orphan.path })
  }
  // A schedule whose handler is to supply its inputs, and a handler that doesn't: no tick would start a run.
  const unsupplied = handlerScheduleProblem(ir.trigger, codeFiles)
  if (unsupplied) {
    if (!lenient) return { error: unsupplied.message, status: 422 }
    diagnostics.push({ source: 'import', ...unsupplied })
  }
  // An entry file that left the node out: it runs, but the node's settings don't.
  if (ir.trigger && lenient) diagnostics.push(...entryBypassWarnings(ir.trigger, codeFiles))

  // Only a read looks for these. Compiling says nothing about whether an
  // import resolves — each file transpiles alone — so a misspelled `#app/`
  // path reaches the deploy untouched. A deploy still finds out the hard
  // way, from the bundler; this is so a check does not have to.
  if (lenient) {
    checked.push('import')
    for (const escape of escapes) {
      diagnostics.push({
        source: 'import',
        message:
          escape.specifier === TOO_COMPLEX
            ? TOO_COMPLEX
            : `${escapeMessage(escape, 'the project')}: imports must stay inside it`,
        path: escape.path,
      })
    }
    // Every deploy file is a resolution target — `#app/data/x.json` is an
    // asset — while only code files are worth scanning for imports.
    // The project's own `imports` map travels into the worker manifest, so
    // a specifier it claims resolves at deploy whatever the file tree holds.
    for (const unresolved of unresolvedAppImports(
      bundleDeployFiles(bundle),
      codeFiles,
      manifest?.imports,
    )) {
      diagnostics.push({
        source: 'import',
        message: `Can’t resolve "${unresolved.specifier}": no project file matches it`,
        path: unresolved.path,
      })
    }
  }

  return {
    adapter,
    bundle,
    ir,
    versionId,
    graphHash: graphHash(version.ir),
    versionNumber: version.version,
    nodeRegistry,
    envVars: generateConfig.envVars,
    dependencies,
    diagnostics,
    requirements,
    checked,
    projectFileRows: loadedFiles.map(({ path, hash }) => ({ path, hash })),
    library: libraryFold.library,
    libraryPaths: libraryFold.paths,
    libraryModules: libraryFold.modules,
  }
}

/**
 * Generated module path → the node whose code it carries. Every node with a
 * module has one of its own, and var names are unique, so a path names
 * exactly one node.
 */
function stepNodesByModule(bundle: GeneratedBundle): Map<string, string> {
  const byModule = new Map<string, string>()
  for (const step of bundle.manifest?.steps ?? []) {
    if (step.filePath !== undefined) byModule.set(step.filePath, step.nodeId)
  }
  return byModule
}

export function isPrepareError(
  result: WorkflowContext | WorkflowPrepareError,
): result is WorkflowPrepareError {
  return 'error' in result
}

// "<Node>: <Field> is required" for each custom or marketplace node field left
// empty, and "isn't one of its options" for a select holding a value it does
// not offer (which would hide the fields that depend on it).
function requiredFieldProblems(
  ir: ArtifactIR,
  definitionOf: (type: string) => NodeDefinition | undefined,
): PrepareDiagnostic[] {
  const problems: PrepareDiagnostic[] = []
  for (const node of ir.nodes) {
    if (isBuiltinNodeType(node.type)) continue
    const definition = definitionOf(node.type)
    const fields = configFields(definition)
    for (const fieldId of missingRequiredFields(definition, node.data)) {
      problems.push({
        source: 'ir',
        nodeId: node.id,
        message: `${node.name}: ${fields[fieldId]?.label ?? fieldId} is required`,
        severity: 'warning',
      })
    }
    for (const fieldId of invalidOptionFields(definition, node.data)) {
      problems.push({
        source: 'ir',
        nodeId: node.id,
        message: `${node.name}: ${fields[fieldId]?.label ?? fieldId} isn’t one of its options`,
        severity: 'warning',
      })
    }
  }
  return problems
}

// "<Node>: <Field> can't be read …" for each custom or marketplace node duration not written as the
// canvas writes it. Built-in nodes' durations are refused when the version is saved.
function durationProblems(
  ir: ArtifactIR,
  definitionOf: (type: string) => NodeDefinition | undefined,
): PrepareDiagnostic[] {
  const problems: PrepareDiagnostic[] = []
  for (const node of ir.nodes) {
    if (isBuiltinNodeType(node.type)) continue
    for (const { label, problem } of durationFieldProblems(
      node,
      definitionOf(node.type),
      ir.kind === 'script' ? 'function' : 'workflow',
    )) {
      problems.push({ source: 'ir', nodeId: node.id, message: `${node.name}: ${label} ${problem}` })
    }
  }
  return problems
}

/**
 * Warnings for a project entry that doesn't call the Trigger node: the file
 * answers instead, and the node's settings (the method, the input checks, the
 * schedules' inputs) no longer apply. A warning: writing your own is allowed.
 */
export function entryBypassWarnings(
  trigger: WorkflowTrigger,
  files: readonly { path: string; source: string }[],
): SourceDiagnostic[] {
  const modules = projectHandlerModules(files)
  const bypassing = (path: string | undefined) => {
    const file = path ? files.find((candidate) => candidate.path === path) : undefined
    return file && !callsTrigger(file.source) ? file.path : undefined
  }
  const warnings: SourceDiagnostic[] = []
  const fetch = bypassing(modules.fetch)
  if (fetch) {
    warnings.push({
      source: 'import',
      severity: 'warning',
      path: fetch,
      message: `${fetch} doesn't call the Trigger node, so its HTTP settings and input checks don't apply. Call httpTrigger or readInputs from #awaitstep/trigger to use them.`,
    })
  }
  // A project still on handlers.ts answers from it, whatever the node says.
  const legacy = files.find((file) => file.path === PROJECT_HANDLERS_PATH)
  if (legacy) {
    warnings.push({
      source: 'import',
      severity: 'warning',
      path: legacy.path,
      message: `${legacy.path} still answers requests, so the Trigger node's HTTP settings and input checks don't apply. Convert it to handler modules to use the node.`,
    })
  }
  const scheduled = (trigger.schedules?.length ?? 0) > 0 ? bypassing(modules.scheduled) : undefined
  if (scheduled) {
    warnings.push({
      source: 'import',
      severity: 'warning',
      path: scheduled,
      message: `${scheduled} doesn't call the Trigger node, so its schedules' inputs aren't checked. Call runTrigger from #awaitstep/trigger to start runs as the node is set up.`,
    })
  }
  return warnings
}

/**
 * One `node` finding for each node whose type is neither built in, a Library
 * node, nor installed in the organization.
 */
export function notInstalledNodeFindings(
  ir: ArtifactIR,
  nodeRegistry: { registry: { get(type: string): unknown } },
): SourceDiagnostic[] {
  return ir.nodes
    .filter((node) => needsInstall(node.type) && !nodeRegistry.registry.get(node.type))
    .map((node) => ({
      source: 'node' as const,
      nodeId: node.id,
      message: `Node “${node.name}” uses “${node.type}”, which isn’t installed in this organization`,
    }))
}

/** A type that has to come from somewhere: not built in, not a Library node. */
function needsInstall(type: string): boolean {
  return !isBuiltinNodeType(type) && type !== 'race' && !type.startsWith(CUSTOM_NODE_TYPE_PREFIX)
}

/**
 * The same findings for a save, which builds no registry: the types the
 * instance does not ship are looked up by id alone (`installedIds`), so no
 * bundle is read.
 */
export async function notInstalledOnSave(
  ir: ArtifactIR,
  /** What the instance ships; an app built without a registry ships nothing. */
  shipped: { registry: { get(type: string): unknown } } | undefined,
  installedIds: (types: string[]) => Promise<string[]>,
): Promise<SourceDiagnostic[]> {
  const asked = [
    ...new Set(
      ir.nodes
        .map((node) => node.type)
        .filter((type) => needsInstall(type) && !shipped?.registry.get(type)),
    ),
  ]
  if (asked.length === 0) return []
  const installed = new Set(await installedIds(asked))
  return notInstalledNodeFindings(ir, {
    registry: { get: (type) => shipped?.registry.get(type) ?? installed.has(type) },
  })
}
