import { create } from 'zustand'
import type { ConfirmWays } from '@awaitstep/ir'

interface ConfirmState {
  /** What the person can confirm with, while the dialog is asking; null when it is closed. */
  asking: ConfirmWays | null
  waiters: ((confirmed: boolean) => void)[]
  ask: (ways: ConfirmWays) => Promise<boolean>
  answer: (confirmed: boolean) => void
}

/**
 * "Confirm it's you": a refused sensitive change asks here and waits. The
 * dialog (signed-in layout) reads `asking` and answers; requests refused at
 * the same moment share the one dialog.
 */
export const useConfirmStore = create<ConfirmState>((set, get) => ({
  asking: null,
  waiters: [],
  ask: (ways) =>
    new Promise<boolean>((resolve) => {
      set((s) => ({ asking: s.asking ?? ways, waiters: [...s.waiters, resolve] }))
    }),
  answer: (confirmed) => {
    const { waiters } = get()
    set({ asking: null, waiters: [] })
    for (const resolve of waiters) resolve(confirmed)
  },
}))
