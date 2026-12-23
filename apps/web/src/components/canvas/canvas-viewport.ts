import type { FitViewOptions } from '@xyflow/react'

// Fitting a small workflow never zooms past 100%, so nodes open at their own
// size instead of blown up to fill the screen. The sides leave room for the
// tool bar and the buttons along the bottom, so no step lands under them.
export const FIT_VIEW_OPTIONS: FitViewOptions = {
  maxZoom: 1,
  padding: { top: '40px', right: '104px', bottom: '104px', left: '40px' },
}
/** How long fit and zoom from the keyboard animate. */
export const VIEW_DURATION_MS = 150
