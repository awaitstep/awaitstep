import { contentHash } from '@awaitstep/codegen'
import type { AssistantChangeList } from '@awaitstep/ir'
import type { AssistantPerson, AssistantUndoStore, DatabaseAdapter } from '@awaitstep/db'
import { canonicalJson } from '../lib/graph-hash.js'

/** The Trigger node's id on the canvas: a document holds it beside its nodes. */
const TRIGGER_ID = '__trigger__'

interface Step {
  id: string
  name: string
  hash: string
}

/** A stored document's nodes, each with its content hashed; where one sits on the canvas is no change. */
function stepsOf(ir: string | null | undefined): Map<string, Step> {
  if (!ir) return new Map()
  let nodes: unknown[]
  try {
    const document = JSON.parse(ir) as { nodes?: unknown; trigger?: object }
    nodes = [
      ...(document.trigger ? [{ ...document.trigger, id: TRIGGER_ID, name: 'Trigger' }] : []),
      ...(Array.isArray(document.nodes) ? document.nodes : []),
    ]
  } catch {
    return new Map()
  }
  return new Map(
    (nodes as Record<string, unknown>[]).map((node): [string, Step] => {
      const { position: _position, ...content } = node
      const id = String(node['id'])
      const name = String(node['name'] ?? id)
      return [id, { id, name, hash: contentHash(canonicalJson(content)) }]
    }),
  )
}

const named = ({ id, name }: Step) => ({ id, name })

/**
 * What a turn changed in each workflow, against the draft kept from before
 * it: the steps by name, and the project files by path.
 */
export async function turnChanges(
  db: DatabaseAdapter,
  undoStore: AssistantUndoStore,
  person: AssistantPerson,
  kept: readonly { id: string; workflowId: string; workflowName: string }[],
): Promise<AssistantChangeList[]> {
  const lists = await Promise.all(
    kept.map(async ({ id, workflowId, workflowName }): Promise<AssistantChangeList | null> => {
      const [undo, graph, files] = await Promise.all([
        undoStore.read(person, id),
        db.getLatestGraph(workflowId),
        db.listWorkflowFileSummaries(workflowId),
      ])
      if (!undo || undo.state !== 'kept') return null
      const before = stepsOf(undo.content.version?.ir)
      const after = stepsOf(graph?.ir)
      const filesBefore = new Map(undo.content.files.map((file) => [file.path, file.hash]))
      const filesNow = new Map(files.map((file) => [file.path, file.hash]))
      const added = [...after.values()].filter((step) => !before.has(step.id)).map(named)
      // A new workflow's first save makes its project's files too: not news beside its steps.
      const isNew = !undo.content.version && added.length > 0
      return {
        workflowId,
        workflowName,
        added,
        changed: [...after.values()]
          .filter((step) => before.has(step.id) && before.get(step.id)!.hash !== step.hash)
          .map(named),
        removed: [...before.values()].filter((s) => !after.has(s.id)).map((s) => s.name),
        files: isNew
          ? []
          : [...new Set([...filesBefore.keys(), ...filesNow.keys()])]
              .filter((path) => filesBefore.get(path) !== filesNow.get(path))
              .sort(),
      }
    }),
  )
  return lists.filter((list) => list !== null)
}
