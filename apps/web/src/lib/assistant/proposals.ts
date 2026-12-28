import type {
  AssistantChat,
  AssistantProposal,
  AssistantProposalRefusal,
  AssistantProposedChange,
} from '@awaitstep/ir'
import { apiErrorOf } from '../api-client'
import { API_BASE, apiPath } from '../api-path'

export type DecideHow = 'keep' | 'discard'

export interface Decision {
  how: DecideHow
  /** The changes, by id. */
  changes: string[]
  /** Of the proposal they were shown in. */
  revision: string
  /** Those kept over what the person changed there since. */
  over?: string[]
}

/** Nothing was kept or discarded, and why. */
export class ProposalRefused extends Error {
  constructor(readonly refusal: AssistantProposalRefusal) {
    super(refusal.problem)
    this.name = 'ProposalRefused'
  }
}

/** Keeps or discards some of what Steppy proposes in a workflow. */
export async function decideProposal(
  org: string,
  workflowId: string,
  decision: Decision,
): Promise<void> {
  const path = `${apiPath`/assistant/workflows/${workflowId}/proposal`}?org=${encodeURIComponent(org)}`
  const response = await fetch(`${API_BASE}${path}`, {
    method: 'POST',
    credentials: 'include',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(decision),
  })
  if (response.ok) return
  if (response.status === 409) {
    const refusal = (await response.json().catch(() => null)) as AssistantProposalRefusal | null
    throw new ProposalRefused(refusal?.problem ? refusal : { problem: 'changed' })
  }
  throw await apiErrorOf(response)
}

export function waitingOf(proposal: AssistantProposal): AssistantProposedChange[] {
  return proposal.changes.filter((change) => change.state === 'waiting')
}

/** Which message shows a proposal: the newest while something waits, then the one that made it. */
export function proposalsByTurn(chat: AssistantChat | undefined): Map<string, AssistantProposal[]> {
  const shown = new Map<string, AssistantProposal[]>()
  const last = chat?.turns.at(-1)?.id
  for (const proposal of chat?.proposals ?? []) {
    const at = waitingOf(proposal).length > 0 ? last : proposal.turnId
    if (at) shown.set(at, [...(shown.get(at) ?? []), proposal])
  }
  return shown
}

/** How much of what was proposed is in the saved workflow; null while something waits, or without any. */
export function keptOf(proposals: readonly AssistantProposal[]): 'all' | 'some' | 'none' | null {
  const changes = proposals.flatMap((proposal) => proposal.changes)
  if (changes.length === 0 || changes.some((change) => change.state === 'waiting')) return null
  const kept = changes.filter((change) => change.state === 'kept').length
  return kept === changes.length ? 'all' : kept > 0 ? 'some' : 'none'
}
