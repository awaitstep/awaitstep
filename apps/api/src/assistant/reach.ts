import type { AssistantNamesake, DatabaseAdapter } from '@awaitstep/db'
import { ASK_FOR_SECRET, ASK_FOR_VARIABLE } from './tools.js'
import { names, without } from './which-workflow.js'

/** Where one message's calls may go. */
export interface Reach {
  /** The message's own workspace; without one, the first a call goes to. */
  home: string | null
  /** The person's words in this chat. */
  said: string
  /** The project's name: words that name it are about all of it. */
  project: string
  /** The workflows it may go to wherever they are: open here, picked, or worked on in this chat. */
  open: Set<string>
  /** Every workflow with the name of this one. */
  namesakes: (workflowId: string) => Promise<AssistantNamesake[]>
  /** What was looked up for this message already. */
  places: Map<string, Place | null>
}

interface Place {
  /** Null for what the whole project shares. */
  workspaceId: string | null
  name: string
}

/** What is asked by an id that is no workflow's or Library item's. */
const OF_NO_PLACE = new Set(['get_node', 'delete_variable'])
const LIBRARY_ITEM = /^(get|read|check|write|publish|delete)_library_/

/**
 * Why a call may not go where it goes. A chat stays in the workspace it was
 * asked in: what was written in one could otherwise lead the model to carry
 * another's code there, to people who can't open it. What the person named,
 * or worked on here before (`open`), is theirs to mix.
 */
export async function outOfReach(
  db: DatabaseAdapter,
  userId: string,
  reach: Reach,
  tool: string,
  args: Record<string, unknown>,
): Promise<string | null> {
  if (tool === 'create_workflow' || tool === 'create_library_item') {
    const made = args['workspaceId']
    if (typeof made !== 'string') return null
    return allowed(db, userId, reach, { workspaceId: made })
  }
  if (OF_NO_PLACE.has(tool)) return null
  const asks = tool === ASK_FOR_SECRET || tool === ASK_FOR_VARIABLE
  const id = args[asks ? 'workflowId' : 'id']
  if (typeof id !== 'string' || reach.open.has(id)) return null
  const item = LIBRARY_ITEM.test(tool)
  const place = reach.places.has(id)
    ? reach.places.get(id)!
    : await (item ? itemPlace(db, userId, id) : workflowPlace(db, userId, id))
  reach.places.set(id, place)
  // Not theirs to open: the call itself says so.
  if (!place) return null
  if (place.workspaceId === null) {
    if (tool !== 'write_library_file' || names(reach.said, place.name)) return null
    return forProject(reach)
      ? null
      : `${place.name} is shared with the whole project, and the person didn’t ask to change it. Nothing was done. Ask them, and have them name it in their answer.`
  }
  return allowed(db, userId, reach, {
    workspaceId: place.workspaceId,
    name: place.name,
    // A name that several have says nothing of which one, nor of where it is.
    alone: async () => item || (await reach.namesakes(id)).length < 2,
  })
}

const ALL_OF_IT = ['whole project', 'entire project', 'project wide', 'shared with the project']

/** Whether the person asked for something all of the project shares. */
export function forProject({ said, project }: Pick<Reach, 'said' | 'project'>): boolean {
  return names(said, project) || ALL_OF_IT.some((words) => names(said, words))
}

async function allowed(
  db: DatabaseAdapter,
  userId: string,
  reach: Reach,
  {
    workspaceId,
    name = '',
    alone,
  }: { workspaceId: string; name?: string; alone?: () => Promise<boolean> },
): Promise<string | null> {
  reach.home ??= workspaceId
  if (reach.home === workspaceId) return null
  const named = names(reach.said, name)
  if (named && (await alone?.())) return null
  const workspace = await db.getWorkspaceIfMember(userId, { id: workspaceId })
  // Its own name may hold the workspace’s: “Sales report” doesn’t say it is in Sales.
  if (!workspace || names(without(reach.said, name), workspace.workspaceName)) return null
  return `That is in another workspace, ${workspace.workspaceName}, which the person didn’t mention. Nothing was done. If this message needs it, ${
    named
      ? `ask which ${name} they mean, and have them pick it with @ in the message box.`
      : `ask whether to use ${name || `the workspace ${workspace.workspaceName}`} and have them name it in their answer.`
  }`
}

async function workflowPlace(db: DatabaseAdapter, userId: string, id: string) {
  const found = await db.getWorkflowForUser(userId, id)
  return found && { workspaceId: found.workflow.workspaceId, name: found.workflow.name }
}

async function itemPlace(db: DatabaseAdapter, userId: string, id: string) {
  const found = await db.getLibraryItemForUser(userId, id)
  return found && { workspaceId: found.item.workspaceId, name: found.item.name }
}
