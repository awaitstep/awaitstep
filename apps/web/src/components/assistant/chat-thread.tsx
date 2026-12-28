import type { AssistantSecretAsk, AssistantTurn } from '@awaitstep/ir'
import { failureLine } from '../../lib/action-toast'
import { doingLine } from '../../lib/assistant/words'
import type { LiveAnswer, RefusedMessage } from '../../stores/assistant-store'
import { Button } from '../ui/button'
import { LoadError } from '../ui/load-error'
import { Bone, LoadingRegion } from '../ui/skeletons'
import { AnswerText } from './answer-text'
import { ChatLine } from './chat-line'
import { ChatProblem } from './chat-problem'
import { ChatTurn, PersonSaid } from './chat-turn'
import { ProblemCard } from './problem-card'
import { useThisChat } from './use-chat'

/**
 * The secrets each message still asks for. Saving one is a message too, so
 * the others stay until something else is said.
 */
function secretsToAsk(turns: readonly AssistantTurn[]): Map<string, AssistantSecretAsk[]> {
  const asks = new Map<string, AssistantSecretAsk[]>()
  const settled = new Set<string>()
  for (const turn of [...turns].reverse()) {
    const open = turn.secrets.filter(({ name }) => !settled.has(name))
    asks.set(turn.id, open)
    for (const { name } of open) settled.add(name)
    if (turn.note?.kind !== 'secret-saved') break
    settled.add(turn.note.name)
  }
  return asks
}

/** What was said in a chat, and the answer being written. */
export function ChatThread() {
  const { chat, live, loading, error, refused, over, retryRead } = useThisChat()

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
  const secrets = live || over ? new Map<string, AssistantSecretAsk[]>() : secretsToAsk(turns)
  return (
    <div className="flex flex-col gap-7">
      {turns.map((turn, i) => (
        <ChatTurn
          key={turn.id}
          turn={turn}
          latest={!live && !refused && !over && i === turns.length - 1}
          secrets={secrets.get(turn.id) ?? []}
        />
      ))}
      {live && <LiveTurn live={live} />}
      {refused && <RefusedTurn refused={refused} />}
    </div>
  )
}

function LiveTurn({ live }: { live: LiveAnswer }) {
  return (
    <article className="flex flex-col gap-4">
      <PersonSaid text={live.text} note={live.note} />
      {live.written && <AnswerText text={live.written} />}
      {(live.stopping || !live.written) && (
        <ChatLine mark="working">{live.stopping ? 'Stopping' : doingLine(live.doing)}</ChatLine>
      )}
    </article>
  )
}

function RefusedTurn({ refused }: { refused: RefusedMessage }) {
  const { send } = useThisChat()
  const { problem, providerName, message, input } = refused

  function handleAgain() {
    void send(input.text, input.note)
  }

  return (
    <article className="flex flex-col gap-4">
      <PersonSaid text={input.text} note={input.note ?? null} />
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
