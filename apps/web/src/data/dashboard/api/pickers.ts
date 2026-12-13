import type {
  HomeProject,
  InvitePlace,
  MenuWorkspace,
  OrgAdminOption,
  SwitcherOrg,
  SwitcherProject,
  SwitcherWorkspace,
  WorkspaceCardData,
  WorkspaceColour,
} from '@awaitstep/ir'
import { initialOf } from '../../../lib/initials'
import { toPerson } from './records'

// The pickers' rows with what they add to draw: the initial, and the colour's type.

export type HomeProjectCard = Omit<HomeProject, 'workspaces'> & {
  initial: string
  workspaces: { id: string; name: string; colour: WorkspaceColour }[]
}
export type SwitcherOrgRow = SwitcherOrg & { initial: string }
export type SwitcherProjectRow = SwitcherProject & { initial: string }
export type SwitcherWorkspaceRow = Coloured<SwitcherWorkspace>
export type MenuWorkspaceRow = Coloured<MenuWorkspace>
export type WorkspaceCardRow = Coloured<WorkspaceCardData>
export type { InvitePlace }

type Coloured<T> = Omit<T, 'colour'> & { colour: WorkspaceColour; initial: string }

export function withInitial<T extends { name: string }>(row: T): T & { initial: string } {
  return { ...row, initial: initialOf(row.name) }
}

export function coloured<T extends { name: string; colour: string }>(row: T): Coloured<T> {
  return { ...row, colour: row.colour as WorkspaceColour, initial: initialOf(row.name) }
}

export function toHomeProject(row: HomeProject): HomeProjectCard {
  return {
    ...withInitial(row),
    workspaces: row.workspaces.map((w) => ({ ...w, colour: w.colour as WorkspaceColour })),
  }
}

export function toGiver(row: OrgAdminOption) {
  return { person: toPerson(row), role: row.role }
}
