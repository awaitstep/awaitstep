import { useState } from 'react'
import type { AssistantVariableAsk, AssistantTurn } from '@awaitstep/ir'
import { failureLine } from '../../lib/action-toast'
import { proposalsByTurn } from '../../lib/assistant/proposals'
import { doingLine } from '../../lib/assistant/words'
import type { LiveAnswer, RefusedMessage } from '../../stores/assistant-store'
import { Button } from '../ui/button'
import { LoadError } from '../ui/load-error'
import { Bone, LoadingRegion } from '../ui/skeletons'
import { AnswerRow } from './answer-row'
import { ChatProblem } from './chat-problem'
import { ChatTurn, PersonSaid } from './chat-turn'
import { ProblemCard } from './problem-card'
import { useThisChat } from './use-chat'
import { WorkBubble } from './work-steps'

/**
 * The secrets and variables each message still asks for. Saving one is a message too, so
 * the others stay until something else is said.
 */
function stillAsked(turns: readonly AssistantTurn[]): Map<string, AssistantVariableAsk[]> {
  const asks = new Map<string, AssistantVariableAsk[]>()
  const settled = new Set<string>()
  for (const turn of [...turns].reverse()) {
    const open = turn.asks.filter(({ name }) => !settled.has(name))
    asks.set(turn.id, open)
    for (const { name } of open) settled.add(name)
    if (!turn.note || turn.note.kind === 'continue') break
    for (const name of [...turn.note.secrets, ...turn.note.plain]) settled.add(name)
  }
  return asks
}

/** What was said in a chat, and the answer being written. */
export function ChatThread() {
  const { chat, live, loading, error, refused, retryRead } = useThisChat()
  /** The answer last written here, and whether what it does is open: it stays so once it is done. */
  const [written, setWritten] = useState<{ turnId: string | null; open: boolean } | null>(null)
  if (live && (written === null || (live.turnId !== null && live.turnId !== written.turnId))) {
    setWritten({ turnId: live.turnId, open: false })
  }

  function handleToggle() {
    setWritten((now) => now && { ...now, open: !now.open })
  }

  if (loading) {
    return (
      <LoadingRegion label="Loading the chat">
        <Bone className="ml-auto h-10 w-2/3" />
        <Bone className="h-20 w-full" />
      </LoadingRegion>
    )
  }
  if (error && !live) {
    return (
      <LoadError
        title="Couldn’t open this chat"
        detail={failureLine(error, 'Try again in a moment.')}
        onRetry={retryRead}
      />
    )
  }
  const turns = (chat?.turns ?? []).filter((turn) => turn.id !== live?.turnId)
  const asks = live ? new Map<string, AssistantVariableAsk[]>() : stillAsked(turns)
  const proposals = proposalsByTurn(chat)
  return (
    <div className="flex flex-col gap-7">
      {turns.map((turn, i) => (
        <ChatTurn
          key={turn.id}
          turn={turn}
          latest={!live && !refused && i === turns.length - 1}
          decides={!live && i === turns.length - 1}
          asks={asks.get(turn.id) ?? []}
          proposals={proposals.get(turn.id) ?? []}
          justWritten={turn.id === written?.turnId ? written : undefined}
        />
      ))}
      {live && <LiveTurn live={live} open={written?.open ?? false} onToggle={handleToggle} />}
      {refused && <RefusedTurn refused={refused} />}
    </div>
  )
}

function LiveTurn({
  live,
  open,
  onToggle,
}: {
  live: LiveAnswer
  open: boolean
  onToggle: () => void
}) {
  return (
    <article className="flex flex-col gap-4">
      <PersonSaid {...live} />
      <AnswerRow mood="work" bubble>
        <WorkBubble
          line={live.stopping ? 'Stopping' : doingLine(live.doing)}
          steps={live.steps}
          open={open}
          onToggle={onToggle}
        />
      </AnswerRow>
    </article>
  )
}

function RefusedTurn({ refused }: { refused: RefusedMessage }) {
  const { send } = useThisChat()
  const { problem, providerName, message, input } = refused

  function handleAgain() {
    const { note, mentions, code } = input
    void send(input.text, { note, mentions, code })
  }

  return (
    <article className="flex flex-col gap-4">
      <PersonSaid {...input} note={input.note ?? null} />
      {problem === 'other' ? (
        <ProblemCard
          title="Your message wasn’t sent"
          line={message ?? 'Try again in a moment.'}
          action={
            <Button type="button" size="sm" variant="outline" onClick={handleAgain}>
              Try again
            </Button>
          }
        />
      ) : (
        <ChatProblem reason={problem} providerName={providerName} onAgain={handleAgain} />
      )}
    </article>
  )
}
