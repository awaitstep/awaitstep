import type { RunSummary } from './api-client'

/**
 * A run recorded as a call: AwaitStep's own `call_` id stands in for a provider
 * instance. One started outside has whatever id it was given there.
 */
export function isCallRun(run: Pick<RunSummary, 'instanceId' | 'trigger'>): boolean {
  return run.instanceId.startsWith('call_') && run.trigger !== 'direct'
}
