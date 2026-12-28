import { useAssistantStatus } from '../../data/dashboard/assistant-chats'
import { ChatThread } from './chat-thread'
import { MessageBox } from './message-box'
import { ModelMenu, showsModelMenu } from './model-menu'
import { PanelFrame, PanelScroll } from './panel-frame'
import { ChatProvider, type ChatState } from './use-chat'
import { useDraft } from './use-draft'

interface ChatPanelProps {
  chat: ChatState
  onClose: () => void
}

/** The Assistant beside the canvas. */
export function ChatPanel({ chat, onClose }: ChatPanelProps) {
  const { live, working } = chat
  const { org } = chat.place
  const draft = useDraft()
  const status = useAssistantStatus(org).data

  function handleSend() {
    void draft.send(chat)
  }

  return (
    <PanelFrame
      className="w-[400px] shrink-0 border-l max-[900px]:absolute max-[900px]:inset-0 max-[900px]:z-30 max-[900px]:w-full max-[900px]:border-l-0"
      onClose={onClose}
    >
      <ChatProvider value={chat}>
        <PanelScroll>
          <ChatThread />
        </PanelScroll>
        <div className="flex shrink-0 flex-col gap-2 p-4 pt-2">
          {chat.heldBack && (
            <p role="alert" className="px-1 text-xs text-status-error">
              Not sent, because your changes couldn’t be saved. Fix that first, then send it again.
            </p>
          )}
          {chat.replacing && (
            <p className="px-1 text-xs text-muted-foreground">
              Your first message deletes the old chat.
            </p>
          )}
          <MessageBox
            value={draft.text}
            onChange={draft.change}
            onSend={handleSend}
            onStop={live ? chat.stop : undefined}
            stopping={live?.stopping}
            busy={working}
            choices={status && showsModelMenu(status) && <ModelMenu org={org} status={status} />}
            placeholder="Ask for a change"
          />
        </div>
      </ChatProvider>
    </PanelFrame>
  )
}
