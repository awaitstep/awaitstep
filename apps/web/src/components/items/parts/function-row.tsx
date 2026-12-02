import { Code } from 'lucide-react'
import type { WorkspaceItem } from '../../../types/dashboard/items'
import type { Allowed } from '../../../types/dashboard/scope'
import { ItemRow } from './item-row'
import { RunActivity } from './run-activity'

interface FunctionRowProps {
  item: WorkspaceItem
  href: string
  /** Names the share switch: "Shared with Project 101: CRM sync". */
  projectName: string
  /** Whether the viewer may flip the switch, and why not. */
  share: Allowed
  onShareChange: (shared: boolean) => void
}

/** One function on a workspace's Functions list, in the same row as a workflow. */
export function FunctionRow({ item, href, projectName, share, onShareChange }: FunctionRowProps) {
  return (
    <ItemRow
      item={item}
      href={href}
      icon={<Code />}
      description={item.description}
      projectName={projectName}
      share={share}
      onShareChange={onShareChange}
      activity={<RunActivity item={item} />}
    />
  )
}
