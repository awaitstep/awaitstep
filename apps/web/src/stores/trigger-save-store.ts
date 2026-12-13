import { create } from 'zustand'

interface TriggerSaveState {
  /** The lines the dialog shows while it is asking; null when it is closed. */
  asking: string[] | null
  waiter: ((confirmed: boolean) => void) | null
  /** Asks before a save that changes how runs start. A second ask while one is open is declined. */
  ask: (lines: string[]) => Promise<boolean>
  answer: (confirmed: boolean) => void
}

export const useTriggerSaveStore = create<TriggerSaveState>((set, get) => ({
  asking: null,
  waiter: null,
  ask: (lines) => {
    if (get().asking) return Promise.resolve(false)
    return new Promise<boolean>((resolve) => set({ asking: lines, waiter: resolve }))
  },
  answer: (confirmed) => {
    const { waiter } = get()
    set({ asking: null, waiter: null })
    waiter?.(confirmed)
  },
}))
