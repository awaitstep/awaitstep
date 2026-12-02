import { ApiError } from '../api-client'

/** Gone, or never this project's: the API says 404 for both. */
export function isMissing(error: Error): boolean {
  return error instanceof ApiError && error.status === 404
}
