import { create } from 'zustand'
import type { WorkspaceSurface } from '../lib/workflows/surfaces'

interface HeldViewState {
  /** The editor view Steppy's test keeps the person in, and of which workflow. */
  held: { workflowId: string; view: WorkspaceSurface } | null
  hold: (held: HeldViewState['held']) => void
}

/** While Steppy tests, Canvas and Code can't be switched: the view on screen follows the test. */
export const useHeldViewStore = create<HeldViewState>((set) => ({
  held: null,
  hold: (held) => set({ held }),
}))
