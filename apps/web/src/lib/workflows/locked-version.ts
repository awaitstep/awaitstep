/** "Version 3", or the API's wording when the number is not known. */
export function lockedVersionName(version: number | null): string {
  return version !== null ? `Version ${version}` : 'The live version'
}
