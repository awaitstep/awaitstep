/**
 * Leaves the first-run screens for an app path, replacing this history entry.
 * A page load: the signed-in layout starts from the account as it is now, and
 * the query arrives as it was written, which an agent app's signed one needs.
 */
export function leaveFirstRun(path: string): void {
  window.location.replace(path)
}
