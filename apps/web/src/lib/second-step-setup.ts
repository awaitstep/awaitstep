import { SECOND_STEP_SETUP_REQUIRED } from '@awaitstep/ir'

// The instance requires a second step (self-hosted Instance settings) and
// this person has none: the API refuses their calls with this code until
// they add one on the welcome flow's Security step.

/**
 * Where to send the person when a response carries that refusal: the Security
 * step, remembering the page they were on. Null for any other response, and
 * on /welcome itself (they are already there).
 */
export function secondStepSetupHref(
  body: unknown,
  location: { pathname: string; search: string },
): string | null {
  if (typeof body !== 'object' || body === null) return null
  if ((body as { code?: unknown }).code !== SECOND_STEP_SETUP_REQUIRED) return null
  if (/^\/welcome(?:\/|$)/i.test(location.pathname)) return null
  const next = encodeURIComponent(`${location.pathname}${location.search}`)
  return `/welcome?step=security&next=${next}`
}
