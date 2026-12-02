// A project's Cloudflare accounts (23a–23c): the API's own shapes.
export type {
  AccountOption,
  AddableAccount,
  AvailableConnectionState,
  DefaultAccount,
  DefaultAccountOption,
  DeployConnections,
  ProjectAccount,
  ProjectAccountCounts,
  ProjectConnectionScope,
  ProjectWorkspaceConnection,
} from '@awaitstep/ir'
import type { ProjectWorkspaceConnection } from '@awaitstep/ir'

/** Where one workspace deploys: its settings row and its page before it has workflows. */
export type WorkspaceAccount = Pick<
  ProjectWorkspaceConnection,
  'connectionId' | 'connectionName' | 'source'
>

/** *Connect a new account* (23b). */
export interface NewProjectConnectionInput {
  name: string
  accountId: string
  token: string
  makeDefault: boolean
}
