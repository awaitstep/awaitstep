import { mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { dirname, join, relative, sep } from 'node:path'
import {
  AWAITSTEP_MODULES_DTS,
  EDITOR_LIB,
  envDeclarationLines,
  scopeDeclarationLines,
  type ScopeDeclarationInput,
} from '@awaitstep/codegen'
import {
  LIBRARY_BUNDLE_DIR,
  LIBRARY_MODULE_IMPORT_PREFIX,
  PROJECT_IMPORT_PREFIX,
  inlineStepNames,
  reassignableInlineNames,
  unwrapInlineCode,
  type EnvDeclaration,
  type NameStyle,
  type NodeDefinition,
  type ResourceDeclaration,
} from '@awaitstep/ir'
import {
  CLOUDFLARE_BINDING_TYPES,
  CLOUDFLARE_ENV_FIRST_LINES,
  CLOUDFLARE_TYPE_PACK,
  bindingsUseCloudflare,
  callNodesUseCloudflare,
  sourcesUseCloudflare,
} from '@awaitstep/provider-cloudflare/editor-types'
import { localWorkflows } from './commands.js'
import { EMPTY_LOCK, LOCAL_DIR, localDefinitions, localDir, readLock } from './nodes.js'
import { fileIn, graphIn, refuseLinks } from './workflow-dir.js'
import { WORKFLOW_MODULE } from './workflow-file.js'
import { WORKFLOW_TYPES_FILE, workflowModuleTypes } from './workflow-types.js'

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
  /** Whether a workflow that names no runtime is written for this one, going by its code, resources and nodes. */
  uses?: (workflow: WorkflowHints) => boolean
}

/** What a workflow folder shows of the runtime it is written for. */
export interface WorkflowHints {
  sources: readonly string[]
  resources: readonly ResourceDeclaration[]
  nodes: ReadonlyArray<{ type: string }>
}

/** The runtimes whose types are written, by the `provider` a workflow names. */
export const PROVIDER_EDITOR_TYPES: Readonly<Record<string, ProviderEditorTypes>> = {
  cloudflare: {
    declarations: CLOUDFLARE_TYPE_PACK,
    envFirst: CLOUDFLARE_ENV_FIRST_LINES,
    bindingType: (binding) =>
      Object.hasOwn(CLOUDFLARE_BINDING_TYPES, binding.kind)
        ? CLOUDFLARE_BINDING_TYPES[binding.kind]
        : undefined,
    uses: ({ sources, resources, nodes }) =>
      sourcesUseCloudflare(sources) ||
      bindingsUseCloudflare(resources) ||
      callNodesUseCloudflare(nodes),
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

interface WorkflowRuntimeTypes extends WorkflowHints {
  provider?: string
  kind: 'workflow' | 'script'
  nameStyle: NameStyle
  /** The nodes as the graph lists them: each output is a name the code can read. */
  named: { id: string; name: string; type: string }[]
  /** What inline steps declare for the code after them, and which of it can be set again. */
  scopeNames: string[]
  reassignableNames: string[]
  env: EnvDeclaration[]
  resources: ResourceDeclaration[]
}

const CODE_FILE = /\.(ts|tsx|mts|js|jsx|mjs)$/
const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)
/** The entries of a list that are objects with a text `name`, and text wherever text is expected. */
function named<T extends { name: string }>(list: unknown, text: readonly string[]): T[] {
  if (!Array.isArray(list)) return []
  return list.filter(
    (item): item is T =>
      isRecord(item) &&
      typeof item.name === 'string' &&
      text.every((key) => item[key] === undefined || typeof item[key] === 'string'),
  )
}

/**
 * What a workflow folder says its code can read from `env`, and what shows
 * the runtime it is written for. A file that can't be read adds nothing.
 */
async function workflowOf(dir: string): Promise<WorkflowRuntimeTypes> {
  const graph = await graphIn(dir)
  const runtime = isRecord(graph) && isRecord(graph.runtime) ? graph.runtime : {}
  const entries = await readdir(dir, { recursive: true, withFileTypes: true }).catch(() => [])
  const sources: string[] = []
  const nodes: { type: string }[] = []
  const outputs: WorkflowRuntimeTypes['named'] = []
  const inline: { type: 'step'; data: { inline: true; code: string } }[] = []
  const node = (value: unknown) => {
    if (!isRecord(value) || typeof value.type !== 'string') return
    nodes.push({ type: value.type })
    if (typeof value.id === 'string' && typeof value.name === 'string') {
      outputs.push({ id: value.id, name: value.name, type: value.type })
    }
    if (typeof value.code !== 'string') return
    sources.push(value.code)
    if (value.type === 'step' && isRecord(value.inputs) && value.inputs.inline === true) {
      inline.push({ type: 'step', data: { inline: true, code: value.code } })
    }
  }
  for (const listed of isRecord(graph) && Array.isArray(graph.nodes) ? graph.nodes : [])
    node(listed)
  for (const entry of entries) {
    if (!entry.isFile()) continue
    const file = join(entry.parentPath, entry.name)
    const path = posix(relative(dir, file))
    // Installed packages and hidden folders are not the workflow's code.
    if (path.split('/').some((part) => part === 'node_modules' || part.startsWith('.'))) continue
    if (CODE_FILE.test(entry.name)) sources.push(await readFile(file, 'utf8').catch(() => ''))
  }
  // An inline step's code is its file's text: the graph holds only the path.
  for (const step of inline) {
    // Only a file of the folder's own: a path that leaves it, or a link, is read as nothing.
    const text = await fileIn(dir, step.data.code)
      .then((file) => readFile(file, 'utf8'))
      .catch(() => '')
    step.data.code = unwrapInlineCode(text)
  }
  return {
    kind: isRecord(graph) && graph.kind === 'script' ? 'script' : 'workflow',
    nameStyle: isRecord(graph) && graph.nameStyle === 'typed' ? 'typed' : 'lowercase',
    named: outputs,
    scopeNames: inline.flatMap((step) => inlineStepNames(step)),
    reassignableNames: inline.flatMap((step) => reassignableInlineNames(step)),
    provider: typeof runtime.provider === 'string' ? runtime.provider : undefined,
    env: named<EnvDeclaration>(runtime.env, []),
    resources: named<ResourceDeclaration>(runtime.resources, ['kind', 'resourceName']).filter(
      (resource) => typeof resource.kind === 'string',
    ),
    sources,
    nodes,
  }
}

/** The runtime a workflow's types are written for: the one it names, or else the one its files show. */
function providerOf(
  workflow: WorkflowRuntimeTypes,
  providers: Readonly<Record<string, ProviderEditorTypes>>,
): string | undefined {
  if (workflow.provider !== undefined) {
    return Object.hasOwn(providers, workflow.provider) ? workflow.provider : undefined
  }
  return Object.keys(providers).find((name) => providers[name]!.uses?.(workflow))
}

/**
 * One workflow's `Env`, from the env vars and resources its graph file
 * declares. With `scope`, what its code reads bare follows: `env`, `event`
 * and each node's output by its name.
 */
export function envDeclarations(
  runtime: { env: readonly EnvDeclaration[]; resources: readonly ResourceDeclaration[] },
  provider?: ProviderEditorTypes,
  scope?: ScopeDeclarationInput,
): string {
  const lines = envDeclarationLines({
    envVarNames: runtime.env.map((variable) => variable.name),
    bindings: runtime.resources,
    first: provider?.envFirst,
    typeOf: (binding) => provider?.bindingType?.(binding) ?? 'any',
  })
  if (scope) lines.push('', ...scopeDeclarationLines(scope))
  return `${lines.join('\n')}\n`
}

/** The compiler options every workflow's project has: the dashboard editor's, so code reads the same in both. */
export function workflowCompilerOptions(typesDir: string, workflowDir: string, helpers?: string) {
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
    // A project another `tsconfig.json` may name in its `references`: that takes `composite` and
    // declarations written somewhere, here beside the project and never in the workflow folder.
    composite: true,
    emitDeclarationOnly: true,
    outDir: 'out',
    rootDir: workflow,
    skipLibCheck: true,
    // No `@types` package joins on its own: one that declares the Node globals would clash with the runtime's.
    types: [],
    paths: {
      // The workflow file's helpers, typed for the nodes installed here.
      ...(helpers !== undefined && { [WORKFLOW_MODULE]: [helpers] }),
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
 * Writes the types of the workflow file's helpers for the nodes installed in
 * the repository. Written with the other types, and again whenever a node is
 * added or removed, so a new node's inputs complete at once.
 */
export async function writeWorkflowTypes(configDir: string): Promise<void> {
  await workflowTypes(configDir)
}

/** Writes them, and says which nodes they were written for. */
async function workflowTypes(configDir: string): Promise<NodeDefinition[]> {
  await localDir(configDir)
  const file = join(configDir, TYPES_DIR, WORKFLOW_TYPES_FILE)
  await refuseLinks(configDir, file)
  await mkdir(dirname(file), { recursive: true })
  const read = await readLock(configDir)
  // A lock file that can't be read leaves the built-in nodes typed; `node install` says what is wrong with it.
  const definitions = await localDefinitions(configDir, 'problem' in read ? EMPTY_LOCK : read.lock)
  await writeFile(file, workflowModuleTypes(definitions))
  return [...definitions]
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

  const definitions = new Map(
    (await workflowTypes(configDir)).map((definition) => [definition.id, definition]),
  )

  const projects: string[] = []
  const used = new Set<string>()
  for (const { dir } of await localWorkflows(root)) {
    const runtime = await workflowOf(dir)
    const providerName = providerOf(runtime, providers)
    const provider = providerName === undefined ? undefined : providers[providerName]
    const project = join(types, 'workflows', relative(root, dir))
    await mkdir(project, { recursive: true })
    await writeFile(
      join(project, ENV_DECLARATIONS),
      envDeclarations(runtime, provider, {
        kind: runtime.kind,
        nodes: runtime.named,
        nameStyle: runtime.nameStyle,
        scopeNames: runtime.scopeNames,
        reassignableNames: runtime.reassignableNames,
        resolveDefinition: (type) => definitions.get(type),
      }),
    )
    const include = [
      `${from(project, dir)}/**/*`,
      // A project that can be referred to wants every file it reads listed, and `**/*` leaves JSON out.
      `${from(project, dir)}/**/*.json`,
      ENV_DECLARATIONS,
      from(project, join(types, SHARED_DECLARATIONS)),
    ]
    if (providerName !== undefined) {
      used.add(providerName)
      include.push(from(project, join(types, `${providerName}.d.ts`)))
    }
    await writeFile(
      join(project, ROOT_TSCONFIG),
      marked({
        compilerOptions: workflowCompilerOptions(
          project,
          dir,
          from(project, join(types, WORKFLOW_TYPES_FILE)),
        ),
        include,
      }),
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
