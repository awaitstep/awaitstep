import type {
  DefaultAccountOption,
  ProjectWorkspaceConnection,
} from '../../types/dashboard/project-connections'
import { scopeLabel } from '../project-connections/project-connections-copy'

/** One account a Settings picker offers. */
export interface AccountChoice {
  id: string
  name: string
  /** "Shared by Acme Inc", "This project only", or "Not added yet". */
  description: string
  /** False for an org account the project hasn't added: choosing it adds it first. */
  attached: boolean
}

/** A choice for the project's default: an org account it hasn't added is added first. */
export function toAccountChoice(option: DefaultAccountOption, orgName: string): AccountChoice {
  return {
    id: option.id,
    name: option.name,
    description: option.attached ? scopeLabel(option, orgName) : 'Not added yet',
    attached: option.attached,
  }
}

/** A workspace's account as its Settings row says it. */
export function workspaceAccountText(
  workspace: Pick<ProjectWorkspaceConnection, 'source' | 'connectionName'>,
): string {
  if (workspace.source === 'override' && workspace.connectionName) return workspace.connectionName
  if (workspace.source === 'default' && workspace.connectionName) {
    return `Project default (${workspace.connectionName})`
  }
  return 'None yet'
}
