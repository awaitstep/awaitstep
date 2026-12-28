/** Why the body can't be sent as JSON, or null when it can (an empty body sends as is). */
export function jsonProblem(body: string): string | null {
  if (body.trim() === '') return null
  try {
    JSON.parse(body)
    return null
  } catch (err) {
    return err instanceof Error ? err.message : 'Not valid JSON'
  }
}

/** A JSON answer indented to read; anything else as it came. */
export function prettyBody(body: string, contentType: string | null): string {
  if (!contentType?.includes('json')) return body
  try {
    return JSON.stringify(JSON.parse(body), null, 2)
  } catch {
    return body
  }
}

/** How a function gets a URL to be called at. */
export const NO_URL_FIX =
  'Turn on its workers.dev subdomain or add a route in its deploy settings, then deploy again.'

/** Why a deployment can't be called: no URL, or only one the server won't call (a route's). */
export const NOT_CALLABLE = `This deployment has no URL AwaitStep can call. ${NO_URL_FIX}`

/** Why something live can't be started: its project uses none of the accounts it is live on. */
export const DROPPED =
  'It’s live only on an account this project no longer uses. Add the account again, or deploy to another.'

/** Why a function can't be called again, or null when it can: HTTP off, or no URL to call it at. */
export function callOffReason(off: { httpOff?: boolean; noUrl?: boolean }): string | null {
  if (off.httpOff) return 'HTTP is off on its Trigger node'
  if (off.noUrl) return `It has no URL to call. ${NO_URL_FIX}`
  return null
}
