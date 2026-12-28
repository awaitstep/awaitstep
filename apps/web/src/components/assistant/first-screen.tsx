import type { AssistantStatus } from '@awaitstep/ir'
import type { WorkspaceSlugs } from '../../lib/dashboard-paths'
import { NewItemDialog } from '../items/new-item-dialog'
import { useNewItem } from '../items/use-new-item'
import { Button } from '../ui/button'
import { AskScreen } from './ask-screen'
import { firstMessageKey } from './use-draft'

interface FirstScreenProps {
  place: WorkspaceSlugs
  status: AssistantStatus
  /** The chat this page began, from its URL. */
  chatId: string | null
  onChat: (chatId: string | null) => void
}

/** The home of a project nothing was built in: the question, or an empty workflow. */
export function FirstScreen({ place, status, chatId, onChat }: FirstScreenProps) {
  const newItem = useNewItem()

  function handleEmpty() {
    newItem.start('workflow', 'blank')
  }

  return (
    <>
      <AskScreen
        place={place}
        status={status}
        chatId={chatId}
        onChat={onChat}
        draftKey={firstMessageKey(place.org, place.project)}
      >
        <Button
          type="button"
          variant="ghost"
          className="self-center text-muted-foreground"
          onClick={handleEmpty}
        >
          Start with an empty workflow
        </Button>
      </AskScreen>
      {newItem.dialog && <NewItemDialog slugs={place} {...newItem.dialog} />}
    </>
  )
}
