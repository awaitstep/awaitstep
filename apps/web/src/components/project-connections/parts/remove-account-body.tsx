import type { AccountRemoval } from '@awaitstep/ir'
import { itemPagePath, type ProjectSlugs } from '../../../lib/dashboard-paths'
import type { ProjectAccount } from '../../../types/dashboard/project-connections'
import { ShellLink } from '../../ui/shell-link'
import { liveOnRemovedText, REMOVAL_UNCHECKED, removeText } from '../project-connections-copy'

interface RemoveAccountBodyProps {
  slugs: ProjectSlugs
  connection: ProjectAccount
  /** Undefined until it has loaded, or when it couldn't be. */
  removal: AccountRemoval | undefined
  /** The read failed: the dialog says what it couldn't check. */
  unchecked: boolean
  projectName: string
}

/** What removing an account changes, and the workflows live on it, each linked to where it is taken down. */
export function RemoveAccountBody({
  slugs,
  connection,
  removal,
  unchecked,
  projectName,
}: RemoveAccountBodyProps) {
  const live = removal?.live
  const more = live ? live.count - live.first.length : 0
  return (
    <>
      {removeText(connection, removal, projectName)}
      {unchecked && !removal && <span className="mt-3 block">{REMOVAL_UNCHECKED}</span>}
      {live && live.count > 0 && (
        <span className="mt-3 flex flex-col gap-1">
          <span>{liveOnRemovedText(connection.scope, live.count)}</span>
          {live.first.map((workflow) => (
            <ShellLink
              key={workflow.id}
              href={itemPagePath(
                { ...slugs, workspace: workflow.workspaceSlug },
                { id: workflow.id },
                'deployments',
              )}
              className="truncate font-medium text-foreground underline underline-offset-2"
            >
              {workflow.name}
            </ShellLink>
          ))}
          {more > 0 && (
            <span>{live.first.length > 0 ? `and ${more} more` : `${more} you can’t open`}</span>
          )}
        </span>
      )}
    </>
  )
}
