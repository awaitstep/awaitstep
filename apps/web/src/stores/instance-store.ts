import type { InstancePublicRules, OssFeature } from '@awaitstep/ir'
import { create } from 'zustand'
import type { InstanceInfo } from '../extensions/instance-features'
import { setRunAddress } from '../lib/workflows/run-endpoint'

interface InstanceState {
  /** Ids of the extensions the API instance turns on (`GET /api/instance`). */
  features: readonly string[]
  /** The open-source features the API instance switches off (`GET /api/instance`). */
  disabled: readonly OssFeature[]
  /** Where other systems run a workflow, when the instance names another address. */
  runUrl?: string
  /** The install's own rules (self-hosted Instance settings); absent where there are none. */
  rules?: InstancePublicRules
  setInstance: (instance: InstanceInfo) => void
}

function sameList(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((item, i) => item === b[i])
}

function sameRules(a: InstancePublicRules | undefined, b: InstancePublicRules | undefined) {
  if (!a || !b) return a === b
  return (
    a.signups === b.signups &&
    a.orgCreation === b.orgCreation &&
    a.requireSecondStep === b.requireSecondStep &&
    a.setupDone === b.setupDone &&
    a.auditLog === b.auditLog
  )
}

export const useInstanceStore = create<InstanceState>((set, get) => ({
  features: [],
  disabled: [],
  setInstance: ({ features, disabled, runUrl, rules }) => {
    // The layout hands over the same loader data on every render: no change, no update.
    setRunAddress(runUrl)
    const current = get()
    const next: Partial<InstanceState> = {}
    if (!sameList(current.features, features)) next.features = features
    if (!sameList(current.disabled, disabled)) next.disabled = disabled
    if (current.runUrl !== runUrl) next.runUrl = runUrl
    if (!sameRules(current.rules, rules)) next.rules = rules
    if (next.features || next.disabled || 'runUrl' in next || 'rules' in next) set(next)
  },
}))
