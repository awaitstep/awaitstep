import type { ItemDeployInFlight } from '@awaitstep/ir'

/** The states of this tab's own deploy stream. */
export type DeployStreamState = 'idle' | 'deploying' | 'success' | 'error' | 'cancelled'

/** Which card the Deploy page's right column shows. */
export type DeployCardKind = 'progress' | 'running' | 'summary'

export interface DeployViewDecision {
  card: DeployCardKind
  /** The deploy running elsewhere, when `card` is `running`. */
  running: ItemDeployInFlight | null
}

/**
 * Decides which card the Deploy page shows — and so whether Deploy is enabled
 * — from this tab's own stream and the workflow's in-flight read. This tab's
 * own deploy keeps its progress card; a deploy running elsewhere (its id isn't
 * this tab's stream's) shows the "running" card and blocks Deploy; with
 * neither, the summary and its Deploy button show.
 */
export function deployViewDecision(input: {
  streamState: DeployStreamState
  streamDeploymentId: string | null
  inFlight: ItemDeployInFlight | null | undefined
}): DeployViewDecision {
  if (input.streamState !== 'idle') return { card: 'progress', running: null }
  const running = input.inFlight ?? null
  if (running && running.deploymentId !== input.streamDeploymentId) {
    return { card: 'running', running }
  }
  return { card: 'summary', running: null }
}
