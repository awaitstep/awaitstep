import { useState } from 'react'
import type { DashboardPage } from './dashboard-page'
import type { FrameScope } from './dashboard-frame'

interface FramedPlace {
  scope: FrameScope
  page: DashboardPage | null
}

/**
 * What the frame draws. While the next place is looked up it stays on the last
 * one, so the menu and path change once, with their names, rather than blinking
 * through placeholders. The editor draws no
 * frame, so it is passed over too (`skip`). Null until there is a place to show.
 */
export function useSettledFrame(next: FramedPlace, skip: boolean): FramedPlace | null {
  const [settled, setSettled] = useState<FramedPlace | null>(null)
  if (skip) return settled
  // Compared by content: both are plain names and slugs, built anew on each render.
  if (JSON.stringify(settled) !== JSON.stringify(next)) setSettled(next)
  return next
}
