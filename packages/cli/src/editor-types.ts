import { mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { dirname, join, relative, sep } from 'node:path'
import { AWAITSTEP_MODULES_DTS, EDITOR_LIB, envDeclarationLines } from '@awaitstep/codegen'
import {
  LIBRARY_BUNDLE_DIR,
  LIBRARY_MODULE_IMPORT_PREFIX,
  LOCAL_GRAPH_FILE,
  PROJECT_IMPORT_PREFIX,
  type EnvDeclaration,
  type ResourceDeclaration,
} from '@awaitstep/ir'
import {
  CLOUDFLARE_BINDING_TYPES,
  CLOUDFLARE_ENV_FIRST_LINES,
  CLOUDFLARE_TYPE_PACK,
} from '@awaitstep/provider-cloudflare/editor-types'
import { localWorkflows } from './commands.js'
import { LOCAL_DIR, localDir } from './nodes.js'
import { refuseLinks } from './workflow-dir.js'

/**
 * Types for the code in the workflow folders, so an editor resolves the
 * generated `#awaitstep/*` modules, `#app/*`, `#modules/*` and `Env` with no
 * instance in reach. Everything is worked out from the files on disk and kept
 * under `.awaitstep/types/`, outside the workflow folders: nothing here is
 * ever a workflow's file, so nothing here is ever pushed.
 *
 * `Env` and what `#app/*` points at differ per workflow, so each workflow is
 * a TypeScript project of its own. An editor finds a file's project by the
 * nearest `tsconfig.json` above it: one at the top of the workflow folders
 * holds no files itself and refers to every workflow's project.
 */

/** What a runtime adds to the types: its ambient declarations and how it names a workflow's resources. */
export interface ProviderEditorTypes {
  /** Ambient declarations for the runtime's own globals and modules. */
  declarations: string
  /** Lines every workflow's `Env` starts with. */
  envFirst?: readonly string[]
  /** The type a resource is bound as; `any` when it names none. */
  bindingType?: (binding: ResourceDeclaration) => string | undefined
}

/** The runtimes whose types are written, by the `provider` a workflow names. */
export const PROVIDER_EDITOR_TYPES: Readonly<Record<string, ProviderEditorTypes>> = {
  cloudflare: {
    declarations: CLOUDFLARE_TYPE_PACK,
    envFirst: CLOUDFLARE_ENV_FIRST_LINES,
    bindingType: (binding) => CLOUDFLARE_BINDING_TYPES[binding.kind],
  },
}

export const TYPES_DIR = `${LOCAL_DIR}/types`
export const ROOT_TSCONFIG = 'tsconfig.json'

/** First line of every settings file written here: how a later run knows the file is its own. */
export const TYPES_MARK = '// Written by awaitstep (pull, fetch, types). Changes here are replaced.'

const SHARED_DECLARATIONS = 'awaitstep.d.ts'
const ENV_DECLARATIONS = 'env.d.ts'

const posix = (path: string) => path.split(sep).join('/')
const from = (dir: string, to: string) => posix(relative(dir, to)) || '.'
const marked = (value: unknown) => `${TYPES_MARK}\n${JSON.stringify(value, null, 2)}\n`

interface WorkflowRuntimeTypes {
  provider?: string
  env: EnvDeclaration[]
  resources: ResourceDeclaration[]
}

/** What a workflow's graph file says its code can read from `env`; nothing when the file can't be read. */
async function runtimeOf(dir: string): Promise<WorkflowRuntimeTypes> {
  const graph = await readFile(join(dir, LOCAL_GRAPH_FILE), 'utf8')
    .then((text) => JSON.parse(text) as { runtime?: Partial<WorkflowRuntimeTypes> } | null)
    .catch(() => null)
  const runtime = graph?.runtime
  const named = <T extends { name: string }>(list: unknown): T[] =>
    Array.isArray(list)
      ? list.filter((item): item is T => typeof (item as T | null)?.name === 'string')
      : []
  return {
    provider: typeof runtime?.provider === 'string' ? runtime.provider : undefined,
    env: named<EnvDeclaration>(runtime?.env),
    resources: named<ResourceDeclaration>(runtime?.resources),
  }
}

/** One workflow's `Env`, from the env vars and resources its graph file declares. */
export function envDeclarations(
  runtime: { env: readonly EnvDeclaration[]; resources: readonly ResourceDeclaration[] },
  provider?: ProviderEditorTypes,
): string {
  const lines = envDeclarationLines({
    envVarNames: runtime.env.map((variable) => variable.name),
    bindings: runtime.resources,
    first: provider?.envFirst,
    typeOf: (binding) => provider?.bindingType?.(binding) ?? 'any',
  })
  return `${lines.join('\n')}\n`
}

/** The compiler options every workflow's project has: the dashboard editor's, so code reads the same in both. */
export function workflowCompilerOptions(typesDir: string, workflowDir: string) {
  const workflow = from(typesDir, workflowDir)
  return {
    target: 'ES2022',
    lib: [...EDITOR_LIB],
    module: 'ESNext',
    moduleResolution: 'Bundler',
    moduleDetection: 'force',
    resolveJsonModule: true,
    allowJs: true,
    checkJs: false,
    strict: false,
    noEmit: true,
    skipLibCheck: true,
    // No `@types` package joins on its own: one that declares the Node globals would clash with the runtime's.
    types: [],
    paths: {
      [`${PROJECT_IMPORT_PREFIX}*`]: [`${workflow}/*`],
      [`${LIBRARY_MODULE_IMPORT_PREFIX}*`]: [
        `${workflow}/${LIBRARY_BUNDLE_DIR}/*`,
        `${workflow}/${LIBRARY_BUNDLE_DIR}/*/index.ts`,
      ],
    },
  }
}

export interface EditorTypesResult {
  /** Workflow folders that got a project. */
  workflows: number
  /** False when a `tsconfig.json` of the person's own is at the top of the workflow folders: it is left alone. */
  rootWritten: boolean
  /** Where the top settings file is, or would be. */
  rootFile: string
}

export interface EditorTypesOptions {
  /** The runtimes types are written for; the built-in ones when absent. */
  providers?: Readonly<Record<string, ProviderEditorTypes>>
}

/**
 * Writes the types for every workflow folder under `root`, replacing what an
 * earlier run wrote. Reads only the files on disk.
 */
export async function writeEditorTypes(
  configDir: string,
  root: string,
  options: EditorTypesOptions = {},
): Promise<EditorTypesResult> {
  const providers = options.providers ?? PROVIDER_EDITOR_TYPES
  await localDir(configDir)
  const types = join(configDir, TYPES_DIR)
  await refuseLinks(configDir, types)
  await rm(types, { recursive: true, force: true })
  await mkdir(types, { recursive: true })
  await writeFile(
    join(types, SHARED_DECLARATIONS),
    `${AWAITSTEP_MODULES_DTS}\ndeclare module 'node:*';\n`,
  )

  const projects: string[] = []
  const used = new Set<string>()
  for (const { dir } of await localWorkflows(root)) {
    const runtime = await runtimeOf(dir)
    const provider = runtime.provider ? providers[runtime.provider] : undefined
    const project = join(types, 'workflows', relative(root, dir))
    await mkdir(project, { recursive: true })
    await writeFile(join(project, ENV_DECLARATIONS), envDeclarations(runtime, provider))
    const include = [
      `${from(project, dir)}/**/*`,
      ENV_DECLARATIONS,
      from(project, join(types, SHARED_DECLARATIONS)),
    ]
    if (provider && runtime.provider) {
      used.add(runtime.provider)
      include.push(from(project, join(types, `${runtime.provider}.d.ts`)))
    }
    await writeFile(
      join(project, ROOT_TSCONFIG),
      marked({ compilerOptions: workflowCompilerOptions(project, dir), include }),
    )
    projects.push(project)
  }
  for (const name of used)
    await writeFile(join(types, `${name}.d.ts`), providers[name]!.declarations)

  const rootFile = join(root, ROOT_TSCONFIG)
  await refuseLinks(configDir, rootFile)
  const existing = await readFile(rootFile, 'utf8').catch(() => null)
  const rootWritten = existing === null || existing.startsWith(TYPES_MARK)
  if (rootWritten) {
    await mkdir(dirname(rootFile), { recursive: true })
    await writeFile(
      rootFile,
      marked({ files: [], references: projects.map((project) => ({ path: from(root, project) })) }),
    )
  }
  return { workflows: projects.length, rootWritten, rootFile }
}
