import { ChatThread } from './chat-thread'
import { ChatProvider, useChat } from './use-chat'

/** A chat whose place is gone, with nowhere else to go on in: it can still be read. */
export function OldChat({ org, chatId }: { org: string; chatId: string | null }) {
  const chat = useChat({
    place: { org, project: '', workspace: '' },
    chatId,
    onStarted: noop,
    over: true,
  })
  return (
    <ChatProvider value={chat}>
      <div className="mx-auto w-full max-w-[680px]">
        <ChatThread />
      </div>
    </ChatProvider>
  )
}

function noop() {}
