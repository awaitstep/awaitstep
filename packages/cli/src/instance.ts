import type { ArtifactIR, NodeDefinition } from '@awaitstep/ir'
import type { Fetch } from './sign-in.js'

/** A place the signed-in CLI reaches, as `GET /key/reach` lists it. */
export interface ReachPlace {
  kind: 'organization' | 'project' | 'workspace'
  id: string
  name: string
  slug: string
  projectId: string | null
  projectSlug: string | null
}

export interface WorkspaceRow {
  id: string
  name: string
  slug: string
}

export interface WorkflowRow {
  id: string
  name: string
  kind: 'workflow' | 'script'
  workspaceId: string
  updatedAt: string
}

/** A workflow's newest version as a pull reads it; `ir` is null before its first save. */
export interface PulledWorkflow {
  name: string
  ir: ArtifactIR | null
  graphHash: string | null
}

/** What a new workflow is made with. Its kind can't change afterwards. */
export interface NewWorkflow {
  name: string
  description?: string
  kind: 'workflow' | 'script'
  workspaceId: string
}

/** How a push ended. Every refusal carries the instance's own words. */
export type PushOutcome =
  | { kind: 'saved'; graphHash: string }
  | { kind: 'moved-on'; message: string; currentGraphHash: string | null }
  | { kind: 'refused'; status: number; message: string; details: PushDetail[] }

export interface PushDetail {
  path?: string
  nodeId?: string
  message: string
}

/** The instance's side of a workflow in one read: its graph hash and each project file's hash. */
export interface ProjectState {
  graphHash: string | null
  files: Record<string, string>
}

/** How writing or deleting one project file ended. */
export type FileOutcome =
  /** `hash` is the file's new hash; null once deleted. */
  | { kind: 'done'; hash: string | null }
  /** The file is no longer what the caller last saw: nothing was written. */
  | { kind: 'moved-on'; message: string }
  | { kind: 'refused'; status: number; message: string; details: PushDetail[] }

export interface LibraryModules {
  modules: { slug: string; version: string }[]
  files: { path: string; source: string }[]
  diagnostics: { message: string }[]
}

export interface CustomNode {
  itemId: string
  version: string
  definition: NodeDefinition
  template: string | null
}

/** What the commands need of an instance. A test, or another transport, brings its own. */
export interface Instance {
  reach(): Promise<{ level: string; places: ReachPlace[] }>
  workspaces(projectId: string): Promise<WorkspaceRow[]>
  workflows(projectId: string, workspaceId: string): Promise<WorkflowRow[]>
  pull(workflowId: string): Promise<PulledWorkflow>
  /** Makes a workflow with no version yet in a workspace of the project, and says its id. */
  create(projectId: string, workflow: NewWorkflow): Promise<{ id: string }>
  /** `baseGraphHash` is the graph last seen; null saves only while the workflow has no version. */
  push(workflowId: string, ir: ArtifactIR, baseGraphHash: string | null): Promise<PushOutcome>
  project(workflowId: string): Promise<ProjectState>
  file(workflowId: string, path: string): Promise<string>
  /** `base` is the hash last seen; null writes only where no file is. */
  writeFile(
    workflowId: string,
    path: string,
    source: string,
    base: string | null,
  ): Promise<FileOutcome>
  deleteFile(workflowId: string, path: string, base: string): Promise<FileOutcome>
  /** Puts the project files as they now are into the workflow's version. */
  commit(workflowId: string): Promise<PushOutcome>
  /**
   * The Library modules the named slugs reach from the workflow's place, at
   * the version a deploy would bundle, with their files under `modules/<slug>/`.
   */
  libraryModules(workflowId: string, slugs: readonly string[]): Promise<LibraryModules>
  /** The published custom nodes among the named Library items that the workflow can place. */
  customNodes(workflowId: string, itemIds: readonly string[]): Promise<CustomNode[]>
  /**
   * The same instance, for one project's workflows. A sign-in that reaches
   * several projects must name the one a workflow is in.
   */
  within(projectId: string | undefined): Instance
}

/** A request the instance refused, with what it said. */
export class InstanceError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message)
  }
}

interface Page<T> {
  data: T[]
  nextCursor: string | null
}

const errorOf = (body: unknown, status: number): string =>
  typeof body === 'object' &&
  body !== null &&
  typeof (body as { error?: unknown }).error === 'string'
    ? (body as { error: string }).error
    : `The instance answered ${status}`

/** The instance over HTTP, as the signed-in CLI. `accessToken` renews itself when it must. */
export function httpInstance(options: {
  instance: string
  fetch: Fetch
  accessToken: () => Promise<string>
  /** How a pause is taken; a test passes its own. */
  wait?: (ms: number) => Promise<void>
  /** The project every workflow call names. */
  projectId?: string
}): Instance {
  // A workflow's own addresses carry the project; the lists name theirs themselves.
  const scoped = (path: string) =>
    options.projectId && path.startsWith('/workflows/')
      ? `${path}${path.includes('?') ? '&' : '?'}projectId=${encodeURIComponent(options.projectId)}`
      : path
  /** Past the instance's rate limit it says how long to wait: waited, then asked again. */
  const RETRIES = 4
  const wait = options.wait ?? ((ms: number) => new Promise<void>((done) => setTimeout(done, ms)))

  async function call(
    path: string,
    init: { method?: string; body?: unknown; headers?: Record<string, string> } = {},
  ) {
    for (let attempt = 0; ; attempt++) {
      const res = await options.fetch(`${options.instance}/api${scoped(path)}`, {
        method: init.method ?? 'GET',
        headers: {
          authorization: `Bearer ${await options.accessToken()}`,
          ...(init.body !== undefined && { 'content-type': 'application/json' }),
          ...init.headers,
        },
        ...(init.body !== undefined && { body: JSON.stringify(init.body) }),
      })
      if (res.status === 429 && attempt < RETRIES) {
        const seconds = Number(res.headers.get('retry-after'))
        await wait(Math.min(Number.isFinite(seconds) && seconds > 0 ? seconds : 5, 65) * 1000)
        continue
      }
      return {
        status: res.status,
        ok: res.ok,
        body: (await res.json().catch(() => null)) as unknown,
      }
    }
  }

  async function read<T>(path: string): Promise<T> {
    const { ok, status, body } = await call(path)
    if (!ok) throw new InstanceError(status, errorOf(body, status))
    return body as T
  }

  async function everyPage<T>(path: string): Promise<T[]> {
    const rows: T[] = []
    let cursor: string | null = null
    do {
      const page: Page<T> = await read(
        `${path}${path.includes('?') ? '&' : '?'}limit=100${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`,
      )
      rows.push(...page.data)
      cursor = page.nextCursor
    } while (cursor)
    return rows
  }

  const id = encodeURIComponent
  const filePath = (workflowId: string, path: string) =>
    `/workflows/${id(workflowId)}/files/${path.split('/').map(id).join('/')}`

  function saved(status: number, ok: boolean, body: unknown): PushOutcome {
    const answer = (body ?? {}) as {
      graphHash?: string
      currentGraphHash?: string | null
      details?: PushDetail[]
    }
    if (ok && typeof answer.graphHash === 'string') {
      return { kind: 'saved', graphHash: answer.graphHash }
    }
    const message = errorOf(body, status)
    if (status === 409) {
      return { kind: 'moved-on', message, currentGraphHash: answer.currentGraphHash ?? null }
    }
    return { kind: 'refused', status, message, details: answer.details ?? [] }
  }

  function fileDone(status: number, ok: boolean, body: unknown): FileOutcome {
    if (ok) {
      const hash = (body as { hash?: unknown } | null)?.hash
      return { kind: 'done', hash: typeof hash === 'string' ? hash : null }
    }
    const message = errorOf(body, status)
    if (status === 409) return { kind: 'moved-on', message }
    const details = (body as { details?: PushDetail[] } | null)?.details
    return { kind: 'refused', status, message, details: Array.isArray(details) ? details : [] }
  }

  return {
    within: (projectId) => {
      const { projectId: _earlier, ...rest } = options
      return httpInstance(projectId ? { ...rest, projectId } : rest)
    },
    reach: () => read('/key/reach'),
    workspaces: async (projectId) =>
      (await read<{ data: WorkspaceRow[] }>(`/workspaces?projectId=${id(projectId)}`)).data,
    workflows: (projectId, workspaceId) =>
      everyPage(`/workflows?projectId=${id(projectId)}&workspaceId=${id(workspaceId)}`),
    async pull(workflowId) {
      const full = await read<{
        workflow: { name: string }
        version: { ir: string | ArtifactIR } | null
        graphHash: string | null
      }>(`/workflows/${id(workflowId)}/full`)
      const ir = full.version?.ir ?? null
      return {
        name: full.workflow.name,
        ir: typeof ir === 'string' ? (JSON.parse(ir) as ArtifactIR) : ir,
        graphHash: full.graphHash,
      }
    },
    async create(projectId, workflow) {
      const { ok, status, body } = await call(`/workflows?projectId=${id(projectId)}`, {
        method: 'POST',
        body: workflow,
      })
      const made = (body as { id?: unknown } | null)?.id
      if (!ok || typeof made !== 'string') throw new InstanceError(status, errorOf(body, status))
      return { id: made }
    },
    async push(workflowId, ir, baseGraphHash) {
      const { ok, status, body } = await call(`/workflows/${id(workflowId)}/versions`, {
        method: 'POST',
        body: { ir, baseGraphHash },
      })
      return saved(status, ok, body)
    },
    async project(workflowId) {
      const project = await read<{
        files: { path: string; hash: string }[]
        version: { graphHash: string } | null
      }>(`/workflows/${id(workflowId)}/project`)
      return {
        graphHash: project.version?.graphHash ?? null,
        files: Object.fromEntries(project.files.map((file) => [file.path, file.hash])),
      }
    },
    file: async (workflowId, path) =>
      (await read<{ source: string }>(filePath(workflowId, path))).source,
    async writeFile(workflowId, path, source, base) {
      const { ok, status, body } = await call(filePath(workflowId, path), {
        method: 'PUT',
        body: { source },
        headers: base === null ? { 'if-none-match': '*' } : { 'if-match': `"${base}"` },
      })
      return fileDone(status, ok, body)
    },
    async deleteFile(workflowId, path, base) {
      const { ok, status, body } = await call(filePath(workflowId, path), {
        method: 'DELETE',
        headers: { 'if-match': `"${base}"` },
      })
      // Already gone is what was asked for.
      return fileDone(status, ok || status === 404, ok || status === 404 ? null : body)
    },
    async libraryModules(workflowId, slugs) {
      const answer = await read<Partial<LibraryModules>>(
        `/workflows/${id(workflowId)}/source/modules?slugs=${slugs.map(id).join(',')}`,
      )
      return {
        modules: answer.modules ?? [],
        files: answer.files ?? [],
        diagnostics: answer.diagnostics ?? [],
      }
    },
    async customNodes(workflowId, itemIds) {
      const wanted = new Set(itemIds)
      const listed = (
        await read<Omit<CustomNode, 'template'>[]>(`/workflows/${id(workflowId)}/custom-nodes`)
      ).filter((node) => wanted.has(node.itemId))
      if (listed.length === 0) return []
      const types = listed.map((node) => id(node.definition.id)).join(',')
      const templates = await read<Record<string, { cloudflare?: string }>>(
        `/workflows/${id(workflowId)}/custom-nodes/templates?types=${types}`,
      )
      return listed.map((node) => ({
        ...node,
        template: Object.hasOwn(templates, node.definition.id)
          ? (templates[node.definition.id]!.cloudflare ?? null)
          : null,
      }))
    },
    async commit(workflowId) {
      const { ok, status, body } = await call(`/workflows/${id(workflowId)}/versions/commit`, {
        method: 'POST',
      })
      return saved(status, ok, body)
    },
  }
}
