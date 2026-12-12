import { create } from 'zustand'
import type { InstanceInfo } from '../extensions/instance-features'
import type { ExtensionSession } from '../extensions/types'
import { setRunAddress } from '../lib/workflows/run-endpoint'

/** What the signed-in layout hands the store: the instance, and what each extension says of the viewer. */
export type InstanceState = Pick<
  InstanceInfo,
  'features' | 'disabled' | 'runUrl' | 'ext' | 'strictCalls'
> & {
  /** Each enabled extension's `session` answer, by id. */
  sessions: Readonly<Record<string, ExtensionSession>>
}

interface InstanceStore extends InstanceState {
  setInstance: (
    instance: Pick<InstanceState, 'features' | 'disabled'> & Partial<InstanceState>,
  ) => void
}

function sameList(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((item, i) => item === b[i])
}

// Small, plain JSON from the API: compared by value, so the same answer is no update.
const sameJson = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b)

export const useInstanceStore = create<InstanceStore>((set, get) => ({
  features: [],
  disabled: [],
  ext: {},
  sessions: {},
  setInstance: ({ features, disabled, runUrl, ext = {}, sessions = {}, strictCalls }) => {
    // The layout hands over the same loader data on every render: no change, no update.
    setRunAddress(runUrl)
    const current = get()
    const next: Partial<InstanceState> = {}
    if (!sameList(current.features, features)) next.features = features
    if (!sameList(current.disabled, disabled)) next.disabled = disabled
    if (current.runUrl !== runUrl) next.runUrl = runUrl
    if (current.strictCalls !== strictCalls) next.strictCalls = strictCalls
    if (!sameJson(current.ext, ext)) next.ext = ext
    if (!sameJson(current.sessions, sessions)) next.sessions = sessions
    if (Object.keys(next).length > 0) set(next)
  },
}))
