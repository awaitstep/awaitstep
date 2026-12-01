// What a project's and a workspace's own pages read, section by section.

export type {
  NewWorkspaceInherits,
  ProjectGeneral,
  ProjectRemoval,
  ProjectWelcome,
  WorkspaceGeneral,
} from '@awaitstep/ir'
import type { WorkspaceWelcome as ApiWorkspaceWelcome } from '@awaitstep/ir'
import type { WorkspaceColour } from '../../components/ui/workspace-colour'
import type { Person } from './session'

/** An empty workspace's welcome: what it already has. */
export interface WorkspaceWelcome extends Pick<ApiWorkspaceWelcome, 'projectKeys' | 'variables'> {
  projectAdmins: { count: number; first: Person[] }
  shared: {
    count: number
    first: { id: string; name: string; from: { name: string; colour: WorkspaceColour } }[]
  }
}
