import { useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import type { AssistantProposal, AssistantProposalRefusal } from '@awaitstep/ir'
import { failureLine } from '../../lib/action-toast'
import { assistantApi } from '../../lib/assistant/api'
import {
  decideProposal,
  ProposalRefused,
  waitingOf,
  type DecideHow,
} from '../../lib/assistant/proposals'
import { PROPOSED_DRAFT_KEY, refreshWorkflow } from '../../stores/assistant-store'
import { dashKeys } from './keys'

/** The open workflow with what waits laid over it; read again once the graph under it was saved. */
export function useProposedDraft(
  org: string,
  workflowId: string,
  graphHash: string | null,
  enabled: boolean,
) {
  const read = useQuery({
    queryKey: [PROPOSED_DRAFT_KEY, workflowId, graphHash],
    queryFn: () => assistantApi.proposedDraft(org, workflowId),
    enabled,
  })
  return enabled ? (read.data?.draft ?? null) : null
}

/** A press that was refused, or the part of it that was. */
export interface RefusedDecision {
  workflowId: string
  how: DecideHow
  changes: string[]
  /** Those the person said to keep over their own changes. */
  over: string[]
  refusal: AssistantProposalRefusal
}

export interface Decisions {
  busy: boolean
  refused: RefusedDecision | null
  /** Why it failed, when it was no question to the person. */
  error: { how: DecideHow; line: string } | null
  decide: (
    proposal: AssistantProposal,
    how: DecideHow,
    changes: string[],
    over?: string[],
  ) => Promise<void>
  /** Everything that still waits. */
  decideAll: (proposals: readonly AssistantProposal[], how: DecideHow) => Promise<void>
}

/** The person's Keep and Discard. `saveFirst` saves their own edits, which kept changes land beside. */
export function useDecisions(
  org: string,
  chatId: string | null,
  saveFirst: (() => Promise<boolean>) | null,
): Decisions {
  const client = useQueryClient()
  const [busy, setBusy] = useState(false)
  const [refused, setRefused] = useState<RefusedDecision | null>(null)
  const [error, setError] = useState<Decisions['error']>(null)

  async function send(
    proposal: Pick<AssistantProposal, 'workflowId' | 'revision'>,
    how: DecideHow,
    changes: string[],
    over: string[],
  ): Promise<RefusedDecision | null> {
    const { workflowId, revision } = proposal
    try {
      await decideProposal(org, workflowId, { how, changes, revision, over })
      return null
    } catch (failure) {
      if (!(failure instanceof ProposalRefused)) throw failure
      const { refusal } = failure
      const refused = { workflowId, how, changes, over, refusal }
      if (refusal.problem !== 'edited') return refused
      // Only what both changed is a question: the others go on.
      const rest = changes.filter((id) => !refusal.edited.includes(id))
      const others = rest.length > 0 ? await send(proposal, how, rest, over) : null
      // They need one that is asked about: that is answered first.
      const waits =
        others?.refusal.problem === 'needs' &&
        others.refusal.needs.some(({ id }) => refusal.edited.includes(id))
      return others && !waits ? others : refused
    }
  }

  async function run(
    work: () => Promise<RefusedDecision | null>,
    how: DecideHow,
    workflowIds: readonly string[],
  ) {
    if (busy) return
    setBusy(true)
    setRefused(null)
    setError(null)
    try {
      if (how === 'keep' && saveFirst && !(await saveFirst())) {
        setError({ how, line: 'Your own edits couldn’t be saved. Fix that first.' })
        return
      }
      setRefused(await work())
    } catch (failure) {
      setError({ how, line: failureLine(failure, 'Try again in a moment.') })
    } finally {
      await Promise.all([
        chatId &&
          client.invalidateQueries({ queryKey: dashKeys.assistantPart(org, 'chat', chatId) }),
        ...workflowIds.flatMap((id) => [
          client.invalidateQueries({ queryKey: dashKeys.assistantPart(org, 'about', id) }),
          refreshWorkflow(id),
        ]),
      ]).catch(() => undefined)
      setBusy(false)
      if (how === 'keep') void client.invalidateQueries({ queryKey: ['dash', 'items', org] })
    }
  }

  return {
    busy,
    refused,
    error,
    decide: (proposal, how, changes, over = []) =>
      run(() => send(proposal, how, changes, over), how, [proposal.workflowId]),
    decideAll: (proposals, how) =>
      run(
        async () => {
          let refused: RefusedDecision | null = null
          for (const proposal of proposals) {
            const ids = waitingOf(proposal).map(({ id }) => id)
            if (ids.length > 0) refused = (await send(proposal, how, ids, [])) ?? refused
          }
          return refused
        },
        how,
        proposals.map(({ workflowId }) => workflowId),
      ),
  }
}
