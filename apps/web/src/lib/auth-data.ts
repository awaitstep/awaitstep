import type { InstancePublicRules, OssFeature } from '@awaitstep/ir'
import { readInstance } from '../extensions/instance-features'
import { isInstanceOwner } from './instance-rules'
import type { SessionData } from '../stores/auth-store'
import type { Organization } from '../stores/org-store'

type Fetch = (path: string, init?: RequestInit) => Promise<Response>

/** What every signed-in page's layout loads. */
export interface AuthData {
  sessionData: SessionData
  organizations: Organization[]
  /** The extensions the API instance turns on. */
  features: string[]
  /** The open-source features the API instance switches off. */
  disabled: OssFeature[]
  /** The install's own rules (self-hosted Instance settings). */
  rules?: InstancePublicRules
  /** The instance requires a second step and this person has none yet. */
  secondStepRequired?: boolean
}

/** What the install still asks of the person before the dashboard (the /welcome gate). */
export function welcomeNeeds(data: Pick<AuthData, 'rules' | 'secondStepRequired' | 'sessionData'>) {
  return {
    secondStep: data.secondStepRequired === true,
    instanceSetup:
      data.rules !== undefined &&
      !data.rules.setupDone &&
      isInstanceOwner(data.rules, data.sessionData.user),
  }
}

/** Whether the person still has to add a second step; a failed read never blocks the page (the API still refuses). */
async function readSecondStepRequired(fetch: Fetch, headers: { cookie: string }): Promise<boolean> {
  try {
    const res = await fetch('/api/account/second-step-setup', { headers })
    if (!res.ok) return false
    return ((await res.json()) as { required?: unknown } | null)?.required === true
  } catch {
    return false
  }
}

/**
 * The session, the viewer's organizations and what the instance turns on and off, read
 * with the request's cookie; null when the cookie holds no session. The
 * instance answer needs no session, so it is asked beside it, not after.
 */
export async function loadAuthData(fetch: Fetch, cookie: string): Promise<AuthData | null> {
  const headers = { cookie }
  const [sessionRes, instance] = await Promise.all([
    fetch('/api/auth/get-session', { headers }),
    readInstance(fetch),
  ])
  if (!sessionRes.ok) return null

  const sessionData = (await sessionRes.json()) as { session?: unknown }
  if (!sessionData?.session) return null

  const user = (sessionData as SessionData).user as { twoFactorEnabled?: boolean | null }
  // Asked only where the rule is on and the session can't already say yes.
  const asksSecondStep = instance.rules?.requireSecondStep === true && !user.twoFactorEnabled
  const [orgsRes, secondStepRequired] = await Promise.all([
    fetch('/api/auth/organization/list', { headers }),
    asksSecondStep ? readSecondStepRequired(fetch, headers) : false,
  ])
  const orgsBody = orgsRes.ok ? await orgsRes.json() : []
  const organizations: Organization[] = Array.isArray(orgsBody) ? orgsBody : []

  return {
    sessionData: sessionData as SessionData,
    organizations,
    ...instance,
    ...(secondStepRequired && { secondStepRequired }),
  }
}
