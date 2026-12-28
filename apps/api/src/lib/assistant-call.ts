import type { Context } from 'hono'
import type { AppEnv } from '../types.js'

/** Who the Assistant calls this API for, in the project it was opened in. */
export interface AssistantCaller {
  userId: string
  userName: string | null
  userEmail: string
  organizationId: string
  projectId: string
  /** The message it is answering: drafts it changes are kept under it, for Undo. */
  turnId: string | null
  /** They pressed “Install”: the calls install nodes for the organization, and do nothing else. */
  installs?: true
  /** They pressed “Test it”: what runs is the workflow with the changes proposed to them. */
  proposed?: true
}

/**
 * The requests the Assistant makes to this API in-process, and for whom.
 * Keyed by the `Request` object itself, so nothing a client sends can claim
 * an entry; the app reads it before anything else and keeps it on the context.
 */
export const assistantCalls = new WeakMap<Request, AssistantCaller>()

/** What a draft's write carries when the Assistant makes it, so the draft before it is kept for Undo. */
export function keptForTurn(c: Context<AppEnv>): { keptFor?: string } {
  const turnId = c.get('assistant')?.turnId
  return turnId ? { keptFor: turnId } : {}
}
