import type { ArtifactIR, WorkflowNode } from '@awaitstep/ir'

/** A node's name and data as the page holds them until Save writes them to the node's file. */
export interface NodeEdit {
  name: string
  data: WorkflowNode['data']
  /** The name and inputs the files held when the edit began: what Save says it started from. */
  base: { name: string; inputs: Record<string, unknown> }
}

export type NodeEdits = Readonly<Record<string, NodeEdit>>

/**
 * A node's inputs as its file holds them: its data, without a step's code,
 * which is a file of its own and never the page's to write.
 */
export function inputsOf(node: Pick<WorkflowNode, 'type' | 'data'>): Record<string, unknown> {
  if (node.type !== 'step' || typeof node.data.code !== 'string') return { ...node.data }
  const { code: _file, ...inputs } = node.data
  return inputs
}

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b)

/** The document with the page's edits on it: what the canvas and the settings show. */
export function withEdits(document: ArtifactIR, edits: NodeEdits): ArtifactIR {
  if (Object.keys(edits).length === 0) return document
  return {
    ...document,
    nodes: document.nodes.map((node) =>
      Object.hasOwn(edits, node.id)
        ? ({ ...node, name: edits[node.id]!.name, data: edits[node.id]!.data } as WorkflowNode)
        : node,
    ),
  } as ArtifactIR
}

/**
 * The edits Save would write, each with the node as the files hold it: those
 * for a node the workflow still has that differ from the files. An edit typed
 * back to what the file says is nothing to save.
 */
export function unsavedEdits(
  edits: NodeEdits,
  nodes: readonly WorkflowNode[],
): { node: WorkflowNode; edit: NodeEdit }[] {
  return nodes.flatMap((node) => {
    if (!Object.hasOwn(edits, node.id)) return []
    const edit = edits[node.id]!
    const changed =
      edit.name !== node.name || !same(inputsOf({ ...node, data: edit.data }), inputsOf(node))
    return changed ? [{ node, edit }] : []
  })
}

/**
 * The edited nodes whose file changed since the edit began: the page holds
 * one thing and the file another, and neither is written over the other.
 */
export function clashing(edits: NodeEdits, nodes: readonly WorkflowNode[]): WorkflowNode[] {
  return unsavedEdits(edits, nodes)
    .filter(
      ({ node, edit }) => edit.base.name !== node.name || !same(edit.base.inputs, inputsOf(node)),
    )
    .map(({ node }) => node)
}

/** One change to a node, on top of any the page already holds for it. */
export function edited(
  edits: NodeEdits,
  node: WorkflowNode,
  change: (now: NodeEdit) => NodeEdit,
): Record<string, NodeEdit> {
  const now = Object.hasOwn(edits, node.id)
    ? edits[node.id]!
    : { name: node.name, data: node.data, base: { name: node.name, inputs: inputsOf(node) } }
  return withEdit(edits, node.id, change(now))
}

/** A node's name and data at one moment: what Undo and Redo step between. */
export type NodeValue = Pick<NodeEdit, 'name' | 'data'>

/** The node as the page shows it now: its edit, or its file. */
export function valueOf(edits: NodeEdits, node: WorkflowNode): NodeValue {
  const held = Object.hasOwn(edits, node.id) ? edits[node.id]! : node
  return { name: held.name, data: held.data }
}

/**
 * The edits after Undo or Redo puts a node at an earlier or later value. What
 * the edit started from is what the page already knows of the file, or the
 * file as it is now, never what the step remembered: a save may have
 * happened in between. A value the file already holds is no edit.
 */
export function stepped(
  edits: NodeEdits,
  node: WorkflowNode,
  value: NodeValue,
): Record<string, NodeEdit> {
  if (value.name === node.name && same(inputsOf({ ...node, data: value.data }), inputsOf(node))) {
    return withEdit(edits, node.id, null)
  }
  const base = Object.hasOwn(edits, node.id)
    ? edits[node.id]!.base
    : { name: node.name, inputs: inputsOf(node) }
  return withEdit(edits, node.id, { name: value.name, data: value.data, base })
}

/** The edits with one node's set, or let go with `null`. */
export function withEdit(
  edits: NodeEdits,
  nodeId: string,
  edit: NodeEdit | null,
): Record<string, NodeEdit> {
  const next = { ...edits }
  if (edit === null) {
    delete next[nodeId]
    return next
  }
  Object.defineProperty(next, nodeId, {
    value: edit,
    enumerable: true,
    writable: true,
    configurable: true,
  })
  return next
}

/**
 * What the page still holds after a save: an edit that was written and not
 * changed since is let go. One changed while it was being saved stays, and now
 * starts from what was written, so the page's own save is never taken for a
 * change made in the files.
 */
export function afterEditSave(
  edits: NodeEdits,
  sent: readonly { node: WorkflowNode; edit: NodeEdit }[],
  written: readonly string[],
): Record<string, NodeEdit> {
  const done = new Set(written)
  const sentBy = new Map(sent.map(({ node, edit }) => [node.id, edit]))
  const sentNode = new Map(sent.map(({ node }) => [node.id, node]))
  return Object.fromEntries(
    Object.entries(edits).flatMap(([id, edit]) => {
      const was = sentBy.get(id)
      if (!was || !done.has(id)) return [[id, edit]]
      if (was === edit) return []
      const inputs = inputsOf({ ...sentNode.get(id)!, data: was.data })
      return [[id, { ...edit, base: { name: was.name, inputs } }]]
    }),
  )
}
