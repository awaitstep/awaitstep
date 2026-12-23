import { create } from 'zustand'

interface DeployDialogState {
  workflowId: string | null
  open: boolean
  /** Editors on screen that can show the dialog. */
  hosts: number
  /** Ignored with no editor on screen: one left while it was saving must not open Deploy later. */
  openDeploy: (workflowId: string) => void
  closeDeploy: () => void
  /** An editor came on screen; the function returned is for when it goes, and closes the dialog with it. */
  attachHost: () => () => void
}

export const useDeployDialogStore = create<DeployDialogState>((set) => ({
  workflowId: null,
  open: false,
  hosts: 0,
  openDeploy: (workflowId) => set((s) => (s.hosts > 0 ? { workflowId, open: true } : s)),
  closeDeploy: () => set({ open: false }),
  attachHost: () => {
    set((s) => ({ hosts: s.hosts + 1 }))
    return () => set((s) => ({ hosts: s.hosts - 1, open: false }))
  },
}))
