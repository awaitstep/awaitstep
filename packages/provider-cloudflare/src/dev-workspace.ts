import { writeFile, mkdir } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import {
  assertSafeBundlePath,
  bundleCodeFiles,
  bundleDeployFiles,
  bundlePackageManifest,
} from '@awaitstep/codegen'
import type { GeneratedBundle, LocalDevOptions } from '@awaitstep/codegen'
import type { WorkflowIR } from '@awaitstep/ir'
import { assertRegistryDependencies } from '@awaitstep/ir'
import { compileBundle } from './compile-bundle.js'
import { detectBindings, detectBindingsFromSource } from './codegen/bindings.js'
import { cloudflareWranglerOverrides } from './codegen/provider-profile.js'
import { getSubScriptBindings } from './codegen/generators/sub-script.js'
import { getSubWorkflowBindings } from './codegen/generators/sub-workflow.js'
import { generateWranglerConfig } from './wrangler-config.js'
import { workerName, cloudflareWorkflowName } from './naming.js'
import { deployClassName } from './deploy/deployer.js'
import { buildWorkerPackageJson, hasDependencies } from './deploy/package-manifest.js'
import { assertBundleContained, buildContainedBundle } from './bundle-containment.js'
import { runToEnd } from './deploy/run-to-end.js'
import {
  TEST_ENTRY_PATH,
  TEST_LOG_PATH,
  TEST_LOG_SOURCE,
  testEntrySource,
  testScriptEntrySource,
} from './test-sessions/test-entry.js'
import { hiddenHosts } from './test-sessions/hidden-text.js'

const INSTALL_TIMEOUT_MS = 60_000
const SECRET_FILE_MODE = 0o600
const ENV_KEY = /^[A-Za-z_][A-Za-z0-9_]*$/

/** What a test session's workspace adds to local dev's. */
export interface TestWorkspace {
  /** The session's random token (`stepToken`): its step marker, and the key to terminate. */
  token: string
  /** The database each Hyperdrive binding connects to, by its name. They hold passwords. */
  testDatabases?: Record<string, string>
}

export interface DevWorkspaceFile {
  path: string
  content: string
  /** Written with owner-only permissions where the filesystem allows it. */
  secret?: boolean
}

/**
 * Everything a bundle needs on disk to run under `wrangler dev`, as plain
 * values: compiled code, a wrangler config, the package manifest and any
 * secrets.
 *
 * One builder for local dev, node test sessions and container test sessions.
 * They write files to different places — a directory, a container — but the
 * contents must not differ, and when they were built separately they drifted:
 * the container copy was missing sub-workflow and Call Script bindings, so
 * those steps threw in a test session while working when deployed.
 *
 * The config is derived the same way the deploy derives it, including the
 * class name the bundle states it exported (`entryClass`) rather than one
 * guessed from the workflow's name.
 */
export async function buildDevWorkspaceFiles(
  bundle: GeneratedBundle,
  options: LocalDevOptions,
  test?: TestWorkspace,
): Promise<DevWorkspaceFile[]> {
  // Compiled here so no caller can forget: `.ts` on disk leaves `#app/worker`
  // unresolvable and every handler-module workflow fails to start.
  const compiled = await compileBundle(bundle)
  const files: DevWorkspaceFile[] = bundleDeployFiles(compiled).map((file) => ({
    path: assertSafeBundlePath(file.path),
    content: file.compiled ?? file.source,
  }))

  const ir = options.ir as WorkflowIR | undefined
  // Same authority as the deploy path: declared bindings from the IR when
  // available, source regex scanning only as the legacy fallback.
  const bindings = ir
    ? detectBindings(ir)
    : detectBindingsFromSource(
        bundleCodeFiles(compiled)
          .map((file) => file.source)
          .join('\n'),
      )
  const subWorkflowBindings = ir ? getSubWorkflowBindings(ir.nodes) : []
  const subScriptBindings = ir ? getSubScriptBindings(ir.nodes) : []
  // The class the bundle states it exported, as a deploy binds it: a workflow
  // without one is refused here as there. A function has none.
  const className =
    options.kind === 'script' ? undefined : deployClassName({ className: compiled.entryClass })
  // A test session runs through its own entry: a workflow's steps reported and one instance
  // endable; a schedule's run shown, for a workflow and a function alike.
  const testEntry = Boolean(test)
  if (test) {
    const entryOptions = {
      entry: compiled.entry,
      token: test.token,
      secretNames: Object.keys(options.secrets ?? {}),
      databaseNames: Object.keys(test.testDatabases ?? {}),
      hiddenHosts: hiddenHosts(test.testDatabases),
    }
    files.push({ path: TEST_LOG_PATH, content: TEST_LOG_SOURCE })
    files.push({
      path: TEST_ENTRY_PATH,
      content:
        className === undefined
          ? testScriptEntrySource(entryOptions)
          : testEntrySource({ ...entryOptions, className }),
    })
  }

  const testDatabases = test?.testDatabases
  files.push({
    path: 'wrangler.json',
    ...(testDatabases && { secret: true }),
    content: generateWranglerConfig({
      kind: options.kind,
      workerName: workerName(options.workflowId),
      // Scripts have no `WorkflowEntrypoint` class — omit className/workflowName.
      ...(className === undefined
        ? {}
        : {
            className,
            workflowName: cloudflareWorkflowName(options.workflowId),
          }),
      main: `./${testEntry ? TEST_ENTRY_PATH : compiled.entry}`,
      vars: options.vars,
      bindings: bindings.length > 0 ? bindings : undefined,
      overrides: ir ? cloudflareWranglerOverrides(ir) : undefined,
      subWorkflowBindings: subWorkflowBindings.length > 0 ? subWorkflowBindings : undefined,
      subScriptBindings: subScriptBindings.length > 0 ? subScriptBindings : undefined,
      localDev: true,
      ...(testDatabases && { localDatabases: testDatabases }),
    }),
  })

  files.push({
    path: 'package.json',
    content: buildWorkerPackageJson({
      name: workspaceName(options.workflowId),
      dependencies: options.dependencies,
      manifestSource: bundlePackageManifest(bundle),
      libraryModules: bundle.libraryModules,
    }),
  })

  const devVars = formatDevVars(options.secrets)
  if (devVars) files.push({ path: '.dev.vars', content: devVars, secret: true })

  return files
}

/**
 * Renders secrets as a `.dev.vars` file. Values are quoted and escaped:
 * unquoted, a PEM key is cut at its first newline, a `#` truncates the rest
 * of the value, and a newline in a value can declare another variable
 * entirely. Keys that are not valid identifiers are dropped rather than
 * written as something wrangler will mis-parse.
 */
export function formatDevVars(secrets: Record<string, string> | undefined): string {
  const lines = Object.entries(secrets ?? {})
    .filter(([key]) => ENV_KEY.test(key))
    .map(([key, value]) => `${key}="${escapeDevVarValue(value)}"`)
  return lines.join('\n')
}

function escapeDevVarValue(value: string): string {
  return value
    .replace(/\\/g, '\\\\')
    .replace(/"/g, '\\"')
    .replace(/\r/g, '\\r')
    .replace(/\n/g, '\\n')
}

function workspaceName(workflowId: string): string {
  return `awaitstep-dev-${workflowId}`.toLowerCase().replace(/[^a-z0-9-]/g, '-')
}

/** Writes a built workspace to a directory. */
export async function writeDevWorkspace(
  dir: string,
  files: readonly DevWorkspaceFile[],
): Promise<void> {
  await mkdir(dir, { recursive: true })
  for (const file of files) {
    const target = join(dir, file.path)
    await mkdir(dirname(target), { recursive: true })
    await writeFile(target, file.content, {
      encoding: 'utf-8',
      ...(file.secret && { mode: SECRET_FILE_MODE }),
    })
  }
}

async function installDependencies(
  dir: string,
  dependencies: Record<string, string> | undefined,
  onProgress?: (stage: string, message: string) => void,
  signal?: AbortSignal,
): Promise<void> {
  if (!hasDependencies(dependencies)) return
  assertRegistryDependencies(dependencies)
  const count = Object.keys(dependencies).length
  onProgress?.(
    'INSTALLING_DEPS',
    `Installing ${count} ${count === 1 ? 'dependency' : 'dependencies'}...`,
  )
  await runToEnd('npm', ['install', '--omit=dev', '--ignore-scripts', '--no-audit', '--no-fund'], {
    cwd: dir,
    timeout: INSTALL_TIMEOUT_MS,
    signal,
    label: 'npm install',
  })
  onProgress?.('INSTALLING_DEPS', 'Dependencies installed')
}

/**
 * Readies a written workspace for a wrangler run that bundles on its own
 * (test session, local dev): installs its dependencies, then proves the
 * build reads nothing outside the directory. One step on purpose — no
 * host-side run can install without the check. The manifest is already
 * written by the builder; it carries the `#app/` import map even when there
 * is nothing to install. Aborting `signal` stops whichever step is running and
 * rejects with a `DeployCancelledError`.
 */
export async function prepareHostWorkspace(
  dir: string,
  dependencies?: Record<string, string>,
  onProgress?: (stage: string, message: string) => void,
  signal?: AbortSignal,
): Promise<void> {
  await installDependencies(dir, dependencies, onProgress, signal)
  // After the install, so dependencies are checked too.
  await assertBundleContained(dir, signal)
}

/**
 * Readies a written workspace for a deploy: installs, then builds into
 * `outdir` and proves that build reads nothing outside `dir`. Returns the
 * bundled entry, to be deployed with `--no-bundle` so the upload is the
 * build that was checked. `outdir` is the caller's to remove. Aborting
 * `signal` stops whichever step is running and rejects with a
 * `DeployCancelledError`.
 */
export async function prepareHostDeploy(
  dir: string,
  dependencies: Record<string, string> | undefined,
  outdir: string,
  onProgress?: (stage: string, message: string) => void,
  signal?: AbortSignal,
): Promise<string> {
  await installDependencies(dir, dependencies, onProgress, signal)
  return buildContainedBundle(dir, outdir, signal)
}
