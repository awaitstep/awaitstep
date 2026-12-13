/**
 * `BETTER_AUTH_SECRET` as an entry reads it: blank or whitespace counts as
 * unset, so no entry signs sessions with a secret of spaces.
 */
export function authSecretFrom(value: string | undefined): string | undefined {
  return value?.trim() ? value : undefined
}
