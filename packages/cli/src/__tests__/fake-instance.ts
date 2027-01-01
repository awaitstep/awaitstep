import { contentHash, type ArtifactIR } from '@awaitstep/ir'
import type {
  CustomNode,
  Instance,
  LibraryModules,
  ReachPlace,
  WorkflowRow,
  WorkspaceRow,
} from '../instance.js'
import { InstanceError } from '../instance.js'

export const stepDoc = (
  name: string,
  files: { path: string; source: string }[] = [],
): ArtifactIR => ({
  kind: 'workflow',
  irVersion: 4,
  nameStyle: 'lowercase',
  metadata: { name, version: 1, createdAt: 'a', updatedAt: 'b' },
  nodes: [
    {
      id: 'charge',
      type: 'step',
      name: 'Charge',
      position: { x: 0, y: 0 },
      version: '1.0.0',
      data: { code: 'export default async function charge() {}\n' },
    },
  ],
  edges: [],
  entryNodeId: 'charge',
  ...(files.length > 0 && { runtime: { files } }),
})

export interface FakeWorkflow {
  row: WorkflowRow
  /** Null until its first save, as a workflow just created is. */
  ir: ArtifactIR | null
  graphHash: string | null
  /** The instance's own project files, the truth a version only copies. */
  files: Map<string, string>
}

/**
 * An instance in memory that guards as the real one does: a save needs the
 * graph hash it holds, a file write the hash of the file it holds (or no file,
 * for a new one). `calls` lists every request that reached it.
 */
export function fakeInstance(
  given: {
    places?: ReachPlace[]
    workspaces?: WorkspaceRow[]
    workflows?: { id: string; name: string; workspaceId?: string; files?: Record<string, string> }[]
    /** What the Library answers for any workflow; left out, the sign-in may not read it. */
    library?: { modules?: LibraryModules; nodes?: CustomNode[] }
  } = {},
) {
  const workflows = new Map<string, FakeWorkflow>()
  for (const { id, name, workspaceId = 'w1', files = {} } of given.workflows ?? [
    { id: 'wf1', name: 'Order paid' },
  ]) {
    workflows.set(id, {
      row: { id, name, kind: 'workflow', workspaceId, updatedAt: '' },
      ir: stepDoc(
        name,
        Object.entries(files).map(([path, source]) => ({ path, source })),
      ),
      graphHash: 'h1',
      files: new Map(Object.entries(files)),
    })
  }
  const calls: string[] = []
  let saves = 1
  const of = (id: string) => {
    const workflow = workflows.get(id)
    if (!workflow) throw new InstanceError(404, 'Not found')
    return workflow
  }
  const instance: Instance = {
    within: () => instance,
    async reach() {
      calls.push('reach')
      return {
        level: 'project',
        places: given.places ?? [
          {
            kind: 'organization',
            id: 'o1',
            name: 'Acme',
            slug: 'acme',
            projectId: null,
            projectSlug: null,
          },
          {
            kind: 'project',
            id: 'p1',
            name: 'Billing',
            slug: 'billing',
            projectId: 'p1',
            projectSlug: 'billing',
          },
        ],
      }
    },
    workspaces: async () => given.workspaces ?? [{ id: 'w1', name: 'Default', slug: 'default' }],
    workflows: async (_project, workspaceId) =>
      [...workflows.values()].map((w) => w.row).filter((row) => row.workspaceId === workspaceId),
    async pull(id) {
      calls.push(`pull ${id}`)
      const workflow = of(id)
      return { name: workflow.row.name, ir: workflow.ir, graphHash: workflow.graphHash }
    },
    async project(id) {
      calls.push(`project ${id}`)
      const workflow = of(id)
      return {
        graphHash: workflow.graphHash,
        files: Object.fromEntries(
          [...workflow.files].map(([path, source]) => [path, contentHash(source)]),
        ),
      }
    },
    async file(id, path) {
      calls.push(`file ${id} ${path}`)
      const source = of(id).files.get(path)
      if (source === undefined) throw new InstanceError(404, 'Not found')
      return source
    },
    async create(projectId, made) {
      const id = `new${workflows.size + 1}`
      calls.push(`create ${projectId} ${made.workspaceId} ${made.kind} ${made.name}`)
      workflows.set(id, {
        row: { id, name: made.name, kind: made.kind, workspaceId: made.workspaceId, updatedAt: '' },
        ir: null,
        graphHash: null,
        files: new Map(),
      })
      return { id }
    },
    async push(id, ir, base) {
      calls.push(`save ${id}`)
      const workflow = of(id)
      if (base !== workflow.graphHash) {
        return { kind: 'moved-on', message: 'changed', currentGraphHash: workflow.graphHash }
      }
      workflow.ir = ir
      workflow.graphHash = `h${++saves}`
      return { kind: 'saved', graphHash: workflow.graphHash }
    },
    async writeFile(id, path, source, base) {
      calls.push(`write ${id} ${path}`)
      const workflow = of(id)
      const held = workflow.files.get(path)
      const heldHash = held === undefined ? null : contentHash(held)
      if (heldHash !== base) return { kind: 'moved-on', message: 'changed' }
      workflow.files.set(path, source)
      return { kind: 'done', hash: contentHash(source) }
    },
    async deleteFile(id, path, base) {
      calls.push(`delete ${id} ${path}`)
      const workflow = of(id)
      const held = workflow.files.get(path)
      if (held !== undefined && contentHash(held) !== base) {
        return { kind: 'moved-on', message: 'changed' }
      }
      workflow.files.delete(path)
      return { kind: 'done', hash: null }
    },
    async libraryModules(id, slugs) {
      calls.push(`modules ${id} ${slugs.join(',')}`)
      if (!given.library) throw new InstanceError(403, 'Forbidden')
      return given.library.modules ?? { modules: [], files: [], diagnostics: [] }
    },
    async customNodes(id, itemIds) {
      calls.push(`custom-nodes ${id} ${itemIds.join(',')}`)
      if (!given.library) throw new InstanceError(403, 'Forbidden')
      return (given.library.nodes ?? []).filter((node) => itemIds.includes(node.itemId))
    },
    async commit(id) {
      calls.push(`commit ${id}`)
      return { kind: 'saved', graphHash: of(id).graphHash }
    },
  }
  /** Someone else saves the graph on the instance. */
  const saveElsewhere = (id: string) => {
    of(id).graphHash = `h${++saves}`
  }
  return { instance, workflows, calls, saveElsewhere }
}
