import { lazy, Suspense, useState, type AnimationEvent } from 'react'
import { Sparkles } from 'lucide-react'
import { cn } from '../../lib/utils'
import { useAssistantDockStore } from '../../stores/assistant-dock-store'
import type { ScopeSlugs } from '../../types/dashboard/scope'
import { Button } from '../ui/button'

const loadPanel = () => import('./dock-panel')
const LazyDockPanel = lazy(() => loadPanel().then((module) => ({ default: module.DockPanel })))

/** So the first opening has it: it moves as soon as the button is pressed. */
function handleNear() {
  void loadPanel()
}

/** What a press set moving, or left where it ended. `still` until the first one: a page never moves by itself. */
type Motion = 'still' | 'opening' | 'opened' | 'closing' | 'closed'

/** The Assistant on every page but the editor: a round button, and the chat it opens over the page. */
export function AssistantDock({ slugs }: { slugs: ScopeSlugs }) {
  const dock = useAssistantDockStore()
  const [motion, setMotion] = useState<Motion>('still')
  const mine = dock.org === slugs.org
  const open = mine && dock.open
  const chatId = mine ? dock.chatId : null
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
    dock.hold(slugs.org, null)
    dock.close()
  }

  // What moves inside them ends here too.
  function handleButtonMoved(event: AnimationEvent) {
    if (event.target === event.currentTarget && opening) setMotion('opened')
  }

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
            open &&
              (motion === 'opening' || motion === 'opened') &&
              'animate-in duration-200 ease-out max-md:slide-in-from-bottom md:fade-in-0 md:zoom-in-90',
            closing &&
              'animate-out duration-150 ease-in fill-mode-forwards max-md:slide-out-to-bottom md:fade-out-0 md:zoom-out-90',
          )}
        >
          <Suspense>
            <LazyDockPanel
              slugs={slugs}
              chatId={chatId}
              onShowChat={handleShowChat}
              onClose={handleClose}
              onOpened={handleOpened}
            />
          </Suspense>
        </div>
      )}
      {((!open && !closing) || opening) && (
        <Button
          type="button"
          data-assistant-button=""
          size="icon"
          inert={opening}
          onClick={handleOpen}
          onPointerEnter={handleNear}
          onFocus={handleNear}
          onAnimationEnd={handleButtonMoved}
          // Closing gives the focus back to what opened it.
          autoFocus={motion === 'closed'}
          aria-label="Open the Assistant"
          title="Assistant"
          className={cn(
            'fixed bottom-[calc(4.5rem+env(safe-area-inset-bottom))] right-4 z-30 size-13 rounded-full shadow-lg md:bottom-6 md:right-6 [&_svg]:size-5.5',
            opening && 'animate-out duration-150 fade-out-0 zoom-out-75 fill-mode-forwards',
            motion === 'closed' && 'animate-in duration-150 fade-in-0 zoom-in-75',
          )}
        >
          <Sparkles aria-hidden="true" />
        </Button>
      )}
    </>
  )
}
