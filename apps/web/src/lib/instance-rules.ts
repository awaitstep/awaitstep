import { useAuthStore } from '../stores/auth-store'
import { useInstanceStore } from '../stores/instance-store'

// What the install's own rules (self-hosted Instance settings) mean for the
// person signed in. Absent rules — a hosted service — restrict nothing.

/** Pure: whether this person runs the install, where it has instance settings. */
export function isInstanceOwner(
  rules: object | undefined,
  user: { instanceOwner?: boolean | null } | null,
): boolean {
  return rules !== undefined && user?.instanceOwner === true
}

/** Pure: whether this person may create an organization. */
export function mayCreateOrg(
  rules: { orgCreation: 'anyone' | 'owners' } | undefined,
  user: { instanceOwner?: boolean | null } | null,
): boolean {
  return rules?.orgCreation !== 'owners' || user?.instanceOwner === true
}

/** Whether the signed-in person is an instance owner: who sees Instance settings. */
export function useIsInstanceOwner(): boolean {
  const rules = useInstanceStore((s) => s.rules)
  const user = useAuthStore((s) => s.user)
  return isInstanceOwner(rules, user)
}

/** Whether the signed-in person may create an organization on this install. */
export function useMayCreateOrg(): boolean {
  const rules = useInstanceStore((s) => s.rules)
  const user = useAuthStore((s) => s.user)
  return mayCreateOrg(rules, user)
}
