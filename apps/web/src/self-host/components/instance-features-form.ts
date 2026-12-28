import { NODE_LIMIT_RULE, isNodeLimit } from '@awaitstep/ir'
import {
  parseRegistryUrl,
  type InstanceFeatures,
  type InstanceSettingsChange,
  type SelfHostSwitch,
  type SwitchLock,
} from '@awaitstep/ir/self-host'

// The Features tab's form as plain data: the switches, the audit log, the
// node registry and the node limit, and what changed.

export const SWITCH_COPY: Record<SelfHostSwitch, { label: string; description: string }> = {
  playground: { label: 'API playground', description: 'The page and its links.' },
  'connections.apiTokens': {
    label: 'Cloudflare API tokens',
    description: 'Connecting an account with a pasted token. OAuth stays.',
  },
  docs: { label: 'Docs link', description: 'In the side menu and the account menu.' },
  landing: { label: 'Landing page', description: 'Off sends visitors straight to sign-in.' },
  agents: {
    label: 'Agent apps',
    description: 'Claude Code, Cursor and other agents signing in. Off cuts off connected ones.',
  },
  assistant: {
    label: 'Assistant',
    description: 'Builds workflows in a chat. Off hides it for everyone. Keys and chats are kept.',
  },
}

/** What the form edits: the registry and the node limit as typed, empty for the configured ones. */
export interface FeaturesValues {
  disabledFeatures: SelfHostSwitch[]
  auditLog: boolean
  registryUrl: string
  nodeLimit: string
}

export function featuresValues(saved: InstanceFeatures): FeaturesValues {
  return {
    disabledFeatures: [...saved.disabledFeatures],
    auditLog: saved.auditLog,
    registryUrl: saved.registryUrl ?? '',
    nodeLimit: saved.nodeLimit === null ? '' : String(saved.nodeLimit),
  }
}

/** The node limit as typed: null for the configured one, NaN for text that is no number. */
function typedNodeLimit(typed: string): number | null {
  return typed.trim() === '' ? null : Number(typed)
}

/** Why the typed node limit can't be saved, or undefined when it can. */
export function nodeLimitError(values: FeaturesValues): string | undefined {
  const limit = typedNodeLimit(values.nodeLimit)
  return limit === null || isNodeLimit(limit) ? undefined : NODE_LIMIT_RULE
}

function sameSet(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((item) => b.includes(item))
}

/** Only the fields that differ from what is saved; null when nothing does. */
export function featuresChange(
  saved: InstanceFeatures,
  values: FeaturesValues,
): InstanceSettingsChange | null {
  const change: InstanceSettingsChange = {}
  if (!sameSet(values.disabledFeatures, saved.disabledFeatures)) {
    change.disabledFeatures = values.disabledFeatures
  }
  if (values.auditLog !== saved.auditLog) change.auditLog = values.auditLog
  if (registryOf(values.registryUrl) !== saved.registryUrl) {
    change.registryUrl = values.registryUrl.trim() || null
  }
  const nodeLimit = typedNodeLimit(values.nodeLimit)
  if (nodeLimit !== saved.nodeLimit && !Number.isNaN(nodeLimit)) change.nodeLimit = nodeLimit
  return Object.keys(change).length > 0 ? change : null
}

/** The registry as the API would save it, so a typed trailing slash is no change. */
function registryOf(typed: string): string | null {
  if (typed.trim() === '') return null
  const parsed = parseRegistryUrl(typed)
  return 'url' in parsed ? parsed.url : typed.trim()
}

/**
 * How a feature's switch shows: where a lock holds it (off by the install's
 * configuration, or on because nothing else would work) rather than what is
 * saved, and why it can't be changed.
 */
export function switchState(
  name: SelfHostSwitch,
  disabled: readonly SelfHostSwitch[],
  locks: Partial<Record<SelfHostSwitch, SwitchLock>>,
): { on: boolean; lockedReason: string | undefined } {
  const lock = locks[name]
  return lock
    ? { on: lock.on, lockedReason: lock.reason }
    : { on: !disabled.includes(name), lockedReason: undefined }
}

/** A switch flipped: `on` means the feature is on, so its name leaves the off list. */
export function withSwitch(
  disabled: readonly SelfHostSwitch[],
  name: SelfHostSwitch,
  on: boolean,
): SelfHostSwitch[] {
  const rest = disabled.filter((item) => item !== name)
  return on ? rest : [...rest, name]
}
