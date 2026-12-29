import { lazy, Suspense, useState, type AnimationEvent } from 'react'
import { cn } from '../../lib/utils'
import { useAssistantDockStore } from '../../stores/assistant-dock-store'
import { chatAbout, useAssistantStore } from '../../stores/assistant-store'
import type { ScopeSlugs } from '../../types/dashboard/scope'
import { AssistantButton } from './assistant-button'
import type { DockItem } from './dock-workflow'
import { panelMotion, type Motion } from './panel-motion'

const loadPanel = () => import('./dock-panel')
const LazyDockPanel = lazy(() => loadPanel().then((module) => ({ default: module.DockPanel })))

/** So the first opening has it: it moves as soon as the button is pressed. */
function handleNear() {
  void loadPanel()
}

/** The Assistant on every page but the editor: its character, and the chat that opens over the page. */
export function AssistantDock({ slugs, item }: { slugs: ScopeSlugs; item?: DockItem }) {
  const dock = useAssistantDockStore()
  const [motion, setMotion] = useState<Motion>('still')
  const mine = dock.org === slugs.org
  const open = mine && dock.open
  const chatId = mine ? dock.chatId : null
  const working = useAssistantStore((s) =>
    item
      ? chatAbout(s.answers, item.id) !== null
      : chatId !== null && s.answers[chatId] !== undefined,
  )
  const greeting = !dock.greeted && !working
  const closing = !open && motion === 'closing'
  const opening = open && motion === 'opening'

  function handleOpen() {
    setMotion('opening')
    dock.show(slugs.org, chatId)
  }

  function handleShowChat(id: string | null) {
    dock.show(slugs.org, id)
  }

  function handleClose() {
    setMotion('closing')
    dock.close()
  }

  /** The chat goes on in the editor: here a new one is next. */
  function handleOpened() {
    setMotion('still')
    // On a workflow's page it was that one's chat: the one held stays.
    if (!item) dock.hold(slugs.org, null)
    dock.close()
  }

  function handleButtonGone() {
    setMotion('opened')
  }

  // What moves inside it ends here too.
  function handlePanelMoved(event: AnimationEvent) {
    if (event.target === event.currentTarget && closing) setMotion('closed')
  }

  return (
    <>
      {(open || closing) && (
        <div
          inert={closing}
          onAnimationEnd={handlePanelMoved}
          className={cn(
            'fixed inset-0 z-40 border-border bg-card md:inset-auto md:bottom-6 md:right-6 md:h-[min(560px,calc(100svh-3rem))] md:w-[400px] md:origin-bottom-right md:overflow-hidden md:rounded-xl md:border md:shadow-2xl',
            panelMotion(motion),
          )}
        >
          <Suspense>
            <LazyDockPanel
              slugs={slugs}
              item={item}
              chatId={chatId}
              onShowChat={handleShowChat}
              onClose={handleClose}
              onOpened={handleOpened}
            />
          </Suspense>
        </div>
      )}
      {((!open && !closing) || opening) && (
        <AssistantButton
          className="fixed bottom-[calc(4.5rem+env(safe-area-inset-bottom))] right-3 z-30 md:bottom-5 md:right-5"
          motion={motion}
          mood={working ? 'work' : greeting ? 'hi' : 'waiting'}
          onOpen={handleOpen}
          onNear={handleNear}
          onGone={handleButtonGone}
        >
          {greeting && (
            <p
              aria-hidden="true"
              onAnimationEnd={dock.setGreeted}
              className="assistant-says pointer-events-none absolute bottom-9 right-full mr-1 whitespace-nowrap rounded-2xl rounded-br-sm bg-foreground px-3.5 py-2.5 text-sm font-medium text-background shadow-lg"
            >
              What are we building?
            </p>
          )}
        </AssistantButton>
      )}
    </>
  )
}
