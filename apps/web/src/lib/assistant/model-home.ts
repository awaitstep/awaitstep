/**
 * Whose model for the Assistant a page sets: an organization's, or that of
 * someone else whose API answers the same requests at a path of its own.
 */
export interface ModelHome {
  /** Its own among the cached reads. */
  key: string
  /** The path before `/model` and `/providers`. */
  path: string
  /** Ends every request, `?` included. */
  query: string
  /** Whether a model on a private address can be used. */
  privateAddress: boolean
  /** Whether it can have several, each under its own name, at `/models` rather than `/model`. */
  several?: boolean
  /** Whether every organization uses it, on one bill. */
  everyone?: boolean
}

export function organizationModel(org: string): ModelHome {
  return {
    key: org,
    path: '/assistant/settings',
    query: `?org=${encodeURIComponent(org)}`,
    privateAddress: false,
    several: true,
  }
}
