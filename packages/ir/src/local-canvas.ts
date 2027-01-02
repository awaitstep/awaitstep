import type { ItemNodes } from './item-page.js'
import type { ArtifactIR } from './types.js'

/**
 * What a local canvas page and the program that serves it say to each other:
 * the workflow folders it can open, one workflow as its files make it, and a
 * node moved. Kept here so both sides read one shape.
 */

/** Something found in a workflow folder's files. */
export interface LocalFinding {
  /** The file the finding is about, where one is known. */
  file?: string
  /** The node's name, where the finding is about one. */
  node?: string
  /** That node's id: names can repeat, ids can't. */
  nodeId?: string
  /** Where in the document, as a save names it (`nodes.2.data.code`). */
  path?: string
  message: string
  /** Said, but a save would still be taken. */
  warning?: boolean
}

/**
 * The node's name to say before a finding's message, or null when the message
 * already says it (a save's messages quote the node they are about).
 */
export function findingNodeName(finding: LocalFinding): string | null {
  if (!finding.node || finding.message.includes(`"${finding.node}"`)) return null
  return finding.node
}

/** A workflow folder, by its path from the folder the workflows are kept in. */
export interface LocalCanvasWorkflow {
  path: string
  name: string
  /** A function, which answers a request straight away; absent for a workflow. */
  kind?: 'script'
}

/** What the page draws: the workflow as the files make it, or why they make none. */
export interface LocalCanvasState {
  name: string
  /** Null when the files don't build a workflow; `findings` says why. */
  document: ArtifactIR | null
  /** The nodes the page can draw with their own names and icons. */
  nodes: ItemNodes
  findings: LocalFinding[]
  /** The file each node is kept in, from the workflow's folder: its own, or the graph file. */
  nodeFiles?: Record<string, string>
}

/** A node dragged to a new place in one workflow folder. */
export interface LocalCanvasMove {
  path: string
  id: string
  x: number
  y: number
}
