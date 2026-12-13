import type { Context } from 'hono'
import type { CallerViewer } from '@awaitstep/db'
import { awaitstepCallTargets, type ArtifactIR } from '@awaitstep/ir'
import type { AppEnv } from '../types.js'

/**
 * What a document calls on AwaitStep, as a save stores it beside the version:
 * every path that makes a version current (a save, a files commit, a revert)
 * passes these to `saveVersion`, so Delete and Unshare know whose next deploy
 * breaks. A Cloudflare tab names something deployed outside AwaitStep, which
 * no workflow row answers to, so it is left out.
 */
export function workflowCalls(ir: Pick<ArtifactIR, 'nodes'>): string[] {
  return awaitstepCallTargets(ir).map((call) => call.target)
}

/**
 * Who is asking, for the callers a warning names: the person, or the API
 * key's creator held to the key's own workspaces. A caller elsewhere in the
 * project is counted but never named to someone who cannot open it.
 */
export function callerViewer(c: Context<AppEnv>): CallerViewer {
  const key = c.get('apiKey')
  return {
    userId: c.get('userId'),
    ...(key?.level === 'workspace' && { workspaceIds: key.workspaceScopes }),
  }
}
