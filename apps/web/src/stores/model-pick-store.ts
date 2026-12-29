import { create } from 'zustand'
import { createJSONStorage, persist } from 'zustand/middleware'
import type { AssistantModelChoice, AssistantStatus } from '@awaitstep/ir'
import { browserStorage } from './ssr-safe-storage'

export interface ModelPick {
  /** The connection's id; null for the instance's. */
  id: string | null
  /** Left out for the connection's first. */
  model?: string
}

interface ModelPickState {
  /** What was picked last, by organization. */
  picks: Record<string, ModelPick>
  pick: (org: string, pick: ModelPick) => void
}

/** Which of an organization's models answers this person, from their next message on. */
export const useModelPickStore = create<ModelPickState>()(
  persist(
    (set) => ({
      picks: {},
      pick: (org, pick) => set((s) => ({ picks: { ...s.picks, [org]: pick } })),
    }),
    { name: 'awaitstep-assistant-pick', storage: createJSONStorage(() => browserStorage()) },
  ),
)

/** The model that answers next: the picked one, else the first of that provider, else the first of all. */
export function usePickedModel(
  org: string,
  status: AssistantStatus | undefined,
): AssistantModelChoice | null {
  const pick = useModelPickStore((s) => s.picks[org])
  const models = status?.models ?? []
  const there = pick ? models.filter(({ id }) => id === pick.id) : []
  return there.find(({ model }) => model === pick?.model) ?? there[0] ?? models[0] ?? null
}
