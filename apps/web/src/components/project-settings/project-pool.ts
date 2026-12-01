import type { ProjectMembers } from '../../types/dashboard/access'

/** People who can already open every workspace, so picking them for one adds nothing. */
export function wholeProjectIds(members: ProjectMembers): Set<string> {
  return new Set(members.wholeProject.map((m) => m.person.id))
}
