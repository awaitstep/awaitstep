/** What a press set moving, or left where it ended. `still` until the first one: nothing slides in with the page. */
export type Motion = 'still' | 'opening' | 'opened' | 'closing' | 'closed'

/** The chat over a page, coming from its corner and going back; from the bottom edge on a phone. */
export function panelMotion(motion: Motion): string | false {
  if (motion === 'closing') {
    return 'animate-out duration-150 ease-in fill-mode-forwards max-md:slide-out-to-bottom md:fade-out-0 md:zoom-out-90'
  }
  return (
    (motion === 'opening' || motion === 'opened') &&
    'animate-in duration-200 ease-out max-md:slide-in-from-bottom md:fade-in-0 md:zoom-in-90'
  )
}
