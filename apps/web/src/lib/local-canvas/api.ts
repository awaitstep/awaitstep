import type { LocalCanvasMove, LocalCanvasState, LocalCanvasWorkflow } from '@awaitstep/ir'

/**
 * The local canvas page's calls to the program that serves it, on this
 * computer. The key is the part after `#` in the address it was opened with.
 */
const key = () => window.location.hash.slice(1)
const headers = () => ({ 'x-awaitstep-key': key() })

async function read<T>(path: string): Promise<T> {
  const response = await fetch(path, { headers: headers() })
  if (!response.ok) throw new Error(`The request failed (${response.status})`)
  return (await response.json()) as T
}

export const localCanvasKeys = {
  workflows: ['local-canvas', 'workflows'] as const,
  workflow: (path: string) => ['local-canvas', 'workflow', path] as const,
}

/** The workflow folders to pick from, and the name of the folder they are kept in. */
export interface LocalWorkflows {
  folder: string
  workflows: LocalCanvasWorkflow[]
}

export function listLocalWorkflows(): Promise<LocalWorkflows> {
  return read<LocalWorkflows>('/api/workflows')
}

export function readLocalWorkflow(path: string): Promise<LocalCanvasState> {
  return read<LocalCanvasState>(`/api/workflow?path=${encodeURIComponent(path)}`)
}

/** Writes a node's new place to the folder's layout file; false when it was not written. */
export async function moveLocalNode(move: LocalCanvasMove): Promise<boolean> {
  try {
    const response = await fetch('/api/layout', {
      method: 'POST',
      headers: { ...headers(), 'content-type': 'application/json' },
      body: JSON.stringify(move),
    })
    return response.ok
  } catch {
    return false
  }
}

/** The address of the stream that says when a file changed. */
export const localEventsUrl = () => `/api/events?key=${encodeURIComponent(key())}`

/** A node's new name and inputs, and the ones the page drew it with. */
export interface LocalNodeEdit {
  path: string
  id: string
  name: string
  inputs: Record<string, unknown>
  was: { name: string; inputs: Record<string, unknown> }
}

/**
 * Writes a node's name and inputs to the file that holds the node. `changed`
 * when the file no longer holds what the page drew; `failed` when it was not
 * written for any other reason.
 */
export async function editLocalNode(
  edit: LocalNodeEdit,
): Promise<'written' | 'changed' | 'failed'> {
  try {
    const response = await fetch('/api/node', {
      method: 'POST',
      headers: { ...headers(), 'content-type': 'application/json' },
      body: JSON.stringify(edit),
    })
    if (response.ok) return 'written'
    return response.status === 409 ? 'changed' : 'failed'
  } catch {
    return 'failed'
  }
}
