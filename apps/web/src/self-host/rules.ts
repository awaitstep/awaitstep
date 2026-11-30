import {
  readInstancePublicRules,
  type ApiInstanceMe,
  type InstancePublicRules,
} from '@awaitstep/ir/self-host'
import type { ExtensionSession, ExtensionSessionContext } from '../extensions/types'
import { useInstanceStore } from '../stores/instance-store'
import { INSTANCE_EXTENSION_ID } from './extension-id'

// What the install's own rules (Instance settings) mean for the person
// signed in, read once per page load by the extension's `session` hook.

/** The extension's own part of its session: the rules it read, and whether the viewer owns the install. */
export interface InstanceSessionData {
  rules: InstancePublicRules
  owner: boolean
}

type Fetch = ExtensionSessionContext['fetch']

/** A read that fails says no: the page still loads, and the API still refuses. */
async function readFlag(
  fetch: Fetch,
  path: string,
  headers: { cookie: string },
  pick: (body: unknown) => boolean,
): Promise<boolean> {
  try {
    const res = await fetch(path, { headers })
    return res.ok ? pick(await res.json()) : false
  } catch {
    return false
  }
}

const ownerOf = (body: unknown) => (body as Partial<ApiInstanceMe> | null)?.owner === true
const requiredOf = (body: unknown) => (body as { required?: unknown } | null)?.required === true

/** Pure: what the rules and ownership mean for the dashboard. */
export function instanceSession(
  rules: InstancePublicRules,
  owner: boolean,
  secondStepRequired: boolean,
): ExtensionSession {
  const data = { rules: { ...rules }, owner } satisfies InstanceSessionData
  return {
    secondStepRequired,
    mayCreateOrg: rules.orgCreation !== 'owners' || owner,
    setupNeeded: owner && !rules.setupDone,
    data,
  }
}

/** The extension's `session` hook. */
export async function readInstanceSession({
  fetch,
  headers,
  info,
  user,
}: ExtensionSessionContext): Promise<ExtensionSession> {
  const rules = readInstancePublicRules(info)
  if (!rules) return {}
  // Asked only where the rule is on and the session can't already say yes.
  const asksSecondStep = rules.requireSecondStep && !user.twoFactorEnabled
  const [owner, secondStepRequired] = await Promise.all([
    readFlag(fetch, `/api/ext/${INSTANCE_EXTENSION_ID}/me`, headers, ownerOf),
    asksSecondStep ? readFlag(fetch, '/api/account/second-step-setup', headers, requiredOf) : false,
  ])
  return instanceSession(rules, owner, secondStepRequired)
}

/** Pure: the extension's part of a session, if it is one this extension wrote. */
export function instanceData(
  session: ExtensionSession | undefined,
): InstanceSessionData | undefined {
  const data = session?.data as Partial<InstanceSessionData> | undefined
  return data?.rules && typeof data.owner === 'boolean' ? (data as InstanceSessionData) : undefined
}

/** The rules and ownership the signed-in layout read, or undefined before it has. */
export function useInstanceSession(): InstanceSessionData | undefined {
  return instanceData(useInstanceStore((s) => s.sessions[INSTANCE_EXTENSION_ID]))
}
