// Where the agent app's login page sends someone: the sign-in server sends
// every authorization that needs a sign-in here, with its own signed query.

/** The sign-in server's parameters on the signed query, not the authorization's own. */
const PROVIDER_PARAMS = ['sig', 'exp', 'ba_iat', 'ba_pl', 'ba_param']

/** Prompts that ask for a sign-in made for this request. */
const FRESH_PROMPTS = new Set(['login', 'create'])

export type Resume =
  /** Signed out: sign in, then come back. */
  | { kind: 'sign-in' }
  /** Signed in before the app asked for a new sign-in: sign out and in again. */
  | { kind: 'sign-in-again' }
  /** Ready: start the authorization again with this query. */
  | { kind: 'authorize'; query: string }

/**
 * What to do with an authorization sent here. The sign-in server sends back
 * every request that asks for a fresh sign-in (`prompt=login`/`create`, or
 * `max_age`) as long as those stay in it, so once the person has signed in
 * after the request was made, they are taken out; otherwise they would come
 * straight back here.
 */
export function resumeAuthorization(search: string, sessionCreatedAt: number | null): Resume {
  if (sessionCreatedAt === null) return { kind: 'sign-in' }
  const params = new URLSearchParams(search)
  const issuedAt = Number(params.get('ba_iat'))
  for (const name of PROVIDER_PARAMS) params.delete(name)

  const prompts = (params.get('prompt') ?? '').split(' ').filter(Boolean)
  const wantsFresh = prompts.some((prompt) => FRESH_PROMPTS.has(prompt)) || params.has('max_age')
  if (wantsFresh) {
    const fresh = Number.isFinite(issuedAt) && issuedAt > 0 && sessionCreatedAt >= issuedAt
    if (!fresh) return { kind: 'sign-in-again' }
    const kept = prompts.filter((prompt) => !FRESH_PROMPTS.has(prompt))
    if (kept.length > 0) params.set('prompt', kept.join(' '))
    else params.delete('prompt')
    params.delete('max_age')
  }
  return { kind: 'authorize', query: params.toString() }
}
