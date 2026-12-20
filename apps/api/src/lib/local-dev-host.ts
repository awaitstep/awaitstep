import {
  GenerateInputError,
  supportsLocalDev,
  type GeneratedBundle,
  type LocalDevOptions,
  type ProcessLogEntry,
} from '@awaitstep/codegen'
import { resolveProvider } from './provider-resolver.js'
import {
  activeLocalDevSession,
  claimLocalDevSession,
  currentLocalDevSession,
  recordLocalDevRuntime,
  releaseLocalDevSession,
  type LocalDevSession,
} from './local-dev-sessions.js'

/** Who a local-dev call is for: the workflow and the organization that owns it. */
export interface LocalDevOwner {
  workflowId: string
  organizationId: string
}

export interface LocalDevStartInput extends LocalDevOwner {
  provider: string
  mode: 'canvas' | 'ide'
  bundle: GeneratedBundle
  options: LocalDevOptions
}

export type LocalDevStartResult =
  | { ok: true; session: LocalDevSession }
  | { ok: false; reason: 'busy' }
  | { ok: false; reason: 'unsupported' }
  | { ok: false; reason: 'failed'; message: string; invalidInput: boolean }

/** A proxied answer from the local worker. */
export interface LocalDevAnswer {
  status: number
  data: unknown
}

/**
 * The one local-dev process a host runs, and who owns it. The routes ask it;
 * where it runs is the entry point's choice. Calls for a workflow that does
 * not own the session answer `null` (or `false`), never another's data.
 */
export interface LocalDevHost {
  start(input: LocalDevStartInput): Promise<LocalDevStartResult>
  current(owner: LocalDevOwner): Promise<LocalDevSession | null>
  /** `false` when the workflow has no session to stop. */
  stop(owner: LocalDevOwner): Promise<boolean>
  trigger(owner: LocalDevOwner, body: unknown): Promise<LocalDevAnswer | null>
  instance(owner: LocalDevOwner, instanceId: string): Promise<LocalDevAnswer | null>
  logs(owner: LocalDevOwner, since?: number): Promise<ProcessLogEntry[] | null>
  /** Stops whatever session runs, for process shutdown. */
  stopAll(): Promise<void>
}

function localDevProvider(id: string) {
  const adapter = resolveProvider(id)
  return supportsLocalDev(adapter) ? adapter : null
}

/** The session this workflow owns and the provider running it, or null. */
function owned(owner: LocalDevOwner) {
  const session = currentLocalDevSession(owner.workflowId, owner.organizationId)
  if (!session) return null
  const adapter = localDevProvider(session.provider)
  return adapter ? { session, adapter } : null
}

/**
 * The host in this process: the session slot in `local-dev-sessions.ts` and
 * the provider's own process. Right wherever one process serves every
 * request; an entry with several hands each of them a host that reaches this
 * one.
 */
export function createInProcessLocalDevHost(): LocalDevHost {
  return {
    async start(input) {
      const adapter = localDevProvider(input.provider)
      if (!adapter) return { ok: false, reason: 'unsupported' }
      const claim = claimLocalDevSession({
        workflowId: input.workflowId,
        organizationId: input.organizationId,
        provider: input.provider,
        mode: input.mode,
      })
      if (!claim.ok) return { ok: false, reason: 'busy' }
      try {
        const result = await adapter.startLocalDev(input.bundle, input.options)
        const session =
          recordLocalDevRuntime(input.workflowId, input.organizationId, result) ?? claim.session
        return { ok: true, session }
      } catch (err) {
        releaseLocalDevSession(input.workflowId, input.organizationId)
        return {
          ok: false,
          reason: 'failed',
          message: err instanceof Error ? err.message : 'Failed to start local dev',
          invalidInput: err instanceof GenerateInputError,
        }
      }
    },
    async current(owner) {
      return currentLocalDevSession(owner.workflowId, owner.organizationId)
    },
    async stop(owner) {
      const found = owned(owner)
      if (!found) return false
      await found.adapter.stopLocalDev()
      releaseLocalDevSession(owner.workflowId, owner.organizationId)
      return true
    },
    async trigger(owner, body) {
      const found = owned(owner)
      return found ? found.adapter.triggerLocalDev(body) : null
    },
    async instance(owner, instanceId) {
      const found = owned(owner)
      return found ? found.adapter.localDevInstance(instanceId) : null
    },
    async logs(owner, since) {
      const found = owned(owner)
      return found ? found.adapter.readLocalDevLogs(since) : null
    },
    async stopAll() {
      const session = activeLocalDevSession()
      if (!session) return
      const adapter = localDevProvider(session.provider)
      if (adapter) await adapter.stopLocalDev()
      releaseLocalDevSession(session.workflowId, session.organizationId)
    },
  }
}
