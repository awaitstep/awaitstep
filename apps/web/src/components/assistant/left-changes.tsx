import type { AssistantProposal, AssistantProposedDraft } from '@awaitstep/ir'
import { useDecisions } from '../../data/dashboard/assistant-proposals'
import { DecideAll, ProposedChanges } from './proposed-changes'
import { useThisChat } from './use-chat'

interface LeftChangesProps {
  draft: AssistantProposedDraft
  workflowId: string
  workflowName: string
}

/** Changes that wait from a chat that isn't here anymore: nothing can be edited until they are decided. */
export function LeftChanges({ draft, workflowId, workflowName }: LeftChangesProps) {
  const { place, chatId, saveFirst } = useThisChat()
  const decisions = useDecisions(place.org, chatId, saveFirst)
  const { project, workspace } = place
  const { revision, changes } = draft
  const proposal: AssistantProposal = {
    workflowId,
    workflowName,
    project,
    workspace,
    turnId: null,
    revision,
    changes,
  }
  return (
    <section
      aria-label="Changes to review"
      className="flex max-h-[40vh] flex-col gap-3 overflow-y-auto pb-2"
    >
      <p className="text-xs text-muted-foreground">
        Changes from an earlier chat are waiting for you.
      </p>
      <ProposedChanges proposal={proposal} named={false} open decisions={decisions} />
      <DecideAll proposals={[proposal]} decisions={decisions} libraryChanged={false} />
    </section>
  )
}
