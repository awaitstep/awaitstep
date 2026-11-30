import {
  normalizeDomain,
  type InstanceSettings,
  type InstanceSettingsChange,
} from '@awaitstep/ir/self-host'

// The General tab's form as plain data: what changed, and turning typed
// text into domains.

export const SIGNUP_OPTIONS = [
  { value: 'open', label: 'Anyone' },
  { value: 'invited', label: 'Invited people only' },
] as const

export const ORG_CREATION_OPTIONS = [
  { value: 'anyone', label: 'Anyone' },
  { value: 'owners', label: 'Instance owners only' },
] as const

/** The editable part of what the API answers. */
export function formValues(settings: InstanceSettings): InstanceSettings {
  return {
    signups: settings.signups,
    allowedDomains: [...settings.allowedDomains],
    orgCreation: settings.orgCreation,
    requireSecondStep: settings.requireSecondStep,
  }
}

function sameSet(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((item) => b.includes(item))
}

/** Only the fields that differ from what is saved; null when nothing does. */
export function changeOf(
  saved: InstanceSettings,
  values: InstanceSettings,
): InstanceSettingsChange | null {
  const change: InstanceSettingsChange = {}
  if (values.signups !== saved.signups) change.signups = values.signups
  if (!sameSet(values.allowedDomains, saved.allowedDomains)) {
    change.allowedDomains = values.allowedDomains
  }
  if (values.orgCreation !== saved.orgCreation) change.orgCreation = values.orgCreation
  if (values.requireSecondStep !== saved.requireSecondStep) {
    change.requireSecondStep = values.requireSecondStep
  }
  return Object.keys(change).length > 0 ? change : null
}

export interface DomainCommit {
  domains: string[]
  /** What stays in the field: the entries that are not domains. */
  draft: string
  error: string | null
}

/** Typed or pasted text added to the list: each domain once, lowercase; the rest stays to be fixed. */
export function commitDomains(current: readonly string[], text: string): DomainCommit {
  const domains = [...current]
  const rejected: string[] = []
  for (const entry of text.split(/[\s,;]+/).filter(Boolean)) {
    const domain = normalizeDomain(entry)
    if (domain === null) rejected.push(entry)
    else if (!domains.includes(domain)) domains.push(domain)
  }
  return {
    domains,
    draft: rejected.join(' '),
    error: rejected.length > 0 ? `“${rejected[0]}” isn’t a domain. Try acme.com.` : null,
  }
}
