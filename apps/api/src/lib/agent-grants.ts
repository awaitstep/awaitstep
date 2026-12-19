/** How long an agent app's grant lasts before the person approves it again. */
export const AGENT_GRANT_LIFETIME_MS = 30 * 24 * 60 * 60 * 1000

/** How long an agent app's access token lasts; the app refreshes it while the grant holds. */
export const AGENT_ACCESS_TOKEN_SECONDS = 60 * 60
