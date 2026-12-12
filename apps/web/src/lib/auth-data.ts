import installed from 'virtual:awaitstep/extensions'
import { readInstance, type InstanceInfo } from '../extensions/instance-features'
import { enabledExtensions } from '../extensions/registry'
import { readExtensionSessions, secondStepRequired, setupNeededBy } from '../extensions/sessions'
import type { ExtensionSession, WebExtension } from '../extensions/types'
import type { SessionData } from '../stores/auth-store'
import type { Organization } from '../stores/org-store'

type Fetch = (path: string, init?: RequestInit) => Promise<Response>

/** What every signed-in page's layout loads. */
export interface AuthData extends Pick<
  InstanceInfo,
  'features' | 'disabled' | 'runUrl' | 'ext' | 'strictCalls'
> {
  sessionData: SessionData
  organizations: Organization[]
  /** What each enabled extension says of the person signed in, by id. */
  sessions: Record<string, ExtensionSession>
}

/** What the install still asks of the person before the dashboard (the /welcome gate). */
export function welcomeNeeds(
  data: Pick<AuthData, 'features' | 'sessions'>,
  extensions: readonly WebExtension[] = installed,
) {
  return {
    secondStep: secondStepRequired(data.sessions),
    setup: setupNeededBy(enabledExtensions(extensions, data.features), data.sessions) !== undefined,
  }
}

/**
 * The session, the viewer's organizations and what the instance turns on and off, read
 * with the request's cookie; null when the cookie holds no session. The
 * instance answer needs no session, so it is asked beside it, not after; the
 * extensions' own reads of the viewer go beside the organizations.
 */
export async function loadAuthData(
  fetch: Fetch,
  cookie: string,
  extensions: readonly WebExtension[] = installed,
): Promise<AuthData | null> {
  const headers = { cookie }
  const [sessionRes, instance] = await Promise.all([
    fetch('/api/auth/get-session', { headers }),
    readInstance(fetch),
  ])
  if (!sessionRes.ok) return null

  const sessionData = (await sessionRes.json()) as { session?: unknown }
  if (!sessionData?.session) return null

  const user = (sessionData as SessionData).user as { twoFactorEnabled?: boolean | null }
  const [orgsRes, sessions] = await Promise.all([
    fetch('/api/auth/organization/list', { headers }),
    readExtensionSessions(
      enabledExtensions(extensions, instance.features),
      { fetch, headers, user },
      instance.ext,
    ),
  ])
  const orgsBody = orgsRes.ok ? await orgsRes.json() : []
  const organizations: Organization[] = Array.isArray(orgsBody) ? orgsBody : []

  return {
    sessionData: sessionData as SessionData,
    organizations,
    features: instance.features,
    disabled: instance.disabled,
    ext: instance.ext,
    ...(instance.runUrl && { runUrl: instance.runUrl }),
    ...(instance.strictCalls && { strictCalls: true }),
    sessions,
  }
}
