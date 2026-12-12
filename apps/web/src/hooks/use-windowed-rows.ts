import {
  defaultRangeExtractor,
  measureElement,
  observeElementRect,
  useVirtualizer,
  type Range,
  type Rect,
  type Virtualizer,
} from '@tanstack/react-virtual'
import { useCallback, type RefObject } from 'react'

/** A tree row's height (`h-6`): what a row is taken to be before it is drawn. */
const ROW_HEIGHT = 24
const OVERSCAN = 12
/** Space above the first row and below the last (`py-1`). */
const LIST_PADDING = 4
/** The list's size until it is laid out: about a screen of rows. */
const INITIAL_RECT: Rect = { width: 0, height: 900 }

/**
 * A list that is not laid out (a hidden tab, or a test without layout) reports
 * a size of zero, which would draw no rows at all. Zero is ignored, so the list
 * keeps its last real size, or a screen's worth before it had one. Its rows
 * read zero too, which would make every row fit: they keep their last size.
 * A hidden list also loses its scroll position without a scroll event, so it
 * is put back where it was when the list shows again.
 */
function observeLaidOutRect(
  instance: Virtualizer<HTMLElement, Element>,
  callback: (rect: Rect) => void,
) {
  let hidden = false
  return observeElementRect(instance, (rect) => {
    if (rect.height === 0) {
      hidden = true
      return
    }
    if (hidden) {
      hidden = false
      const element = instance.scrollElement
      const offset = instance.scrollOffset ?? 0
      if (element && element.scrollTop !== offset) element.scrollTop = offset
    }
    callback(rect)
  })
}

function measureLaidOutRow(
  element: Element,
  entry: ResizeObserverEntry | undefined,
  instance: Virtualizer<HTMLElement, Element>,
) {
  const size = measureElement(element, entry, instance)
  if (size > 0) return size
  const index = instance.indexFromElement(element)
  return instance.measurementsCache[index]?.size ?? instance.options.estimateSize(index)
}

interface WindowedRowsOptions {
  /** The row keys, in order. */
  keys: readonly string[]
  /** The scrolling element the rows sit in. */
  scrollRef: RefObject<HTMLElement | null>
  /**
   * Rows drawn even while scrolled away: the row Tab lands on, a row whose
   * menu is open, a row being renamed. Each has to exist in the page.
   */
  pinned?: readonly (string | null | undefined)[]
  /** What a row is taken to be before it is drawn; drawn rows are measured. */
  rowHeight?: number
}

/**
 * Where a drawn row sits: set with `top`, never a `transform`. A transform
 * makes the row the frame for anything `position: fixed` inside it, so a
 * right-click menu anchored at the cursor would open offset by the row's
 * own position.
 */
export function windowedRowStyle(start: number): { top: number } {
  return { top: start }
}

/**
 * Draws only the rows in view (and a few either side), so a list of 2,000
 * steps puts a screenful of rows in the page rather than all of them. A row
 * found by its key can be scrolled into view and focused.
 */
export function useWindowedRows({
  keys,
  scrollRef,
  pinned = [],
  rowHeight = ROW_HEIGHT,
}: WindowedRowsOptions) {
  const pinnedIndexes = pinned.flatMap((key) => {
    if (!key) return []
    const index = keys.indexOf(key)
    return index === -1 ? [] : [index]
  })
  const pinnedKey = pinnedIndexes.join(',')

  const rangeExtractor = useCallback(
    (range: Range) => {
      const shown = new Set(defaultRangeExtractor(range))
      for (const index of pinnedKey ? pinnedKey.split(',').map(Number) : []) shown.add(index)
      return [...shown].sort((a, b) => a - b)
    },
    [pinnedKey],
  )

  const getItemKey = useCallback((index: number) => keys[index] ?? index, [keys])

  const virtualizer = useVirtualizer({
    count: keys.length,
    getScrollElement: () => scrollRef.current,
    estimateSize: () => rowHeight,
    overscan: OVERSCAN,
    getItemKey,
    paddingStart: LIST_PADDING,
    paddingEnd: LIST_PADDING,
    rangeExtractor,
    initialRect: INITIAL_RECT,
    observeElementRect: observeLaidOutRect,
    measureElement: measureLaidOutRow,
  })

  /** Brings the row into view if it is not drawn, then runs `then` once it is. */
  const reveal = useCallback(
    (key: string, then: () => void) => {
      const index = keys.indexOf(key)
      if (index === -1) return
      const drawn = virtualizer.getVirtualItems().some((item) => item.index === index)
      if (drawn) return then()
      virtualizer.scrollToIndex(index, { align: 'auto' })
      requestAnimationFrame(() => requestAnimationFrame(then))
    },
    [keys, virtualizer],
  )

  return {
    items: virtualizer.getVirtualItems(),
    totalSize: virtualizer.getTotalSize(),
    measureElement: virtualizer.measureElement,
    reveal,
  }
}
