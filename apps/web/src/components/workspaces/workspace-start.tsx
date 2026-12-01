import type { ReactNode } from 'react'
import { Cloud, Plus, Share2, Users, type LucideIcon } from 'lucide-react'
import { useProjectConnections } from '../../data/dashboard/project-connections'
import { useViewer } from '../../data/dashboard/session'
import {
  projectPagePath,
  withNewDialog,
  workspacePath,
  workspaceSettingsPath,
  type WorkspaceSlugs,
} from '../../lib/dashboard-paths'
import { useFeatureOn } from '../../lib/feature-switches'
import type { SharedItem } from '../../types/dashboard/items'
import type { ScopeWorkspace } from '../../types/dashboard/scope'
import type { WorkspaceFace } from '../../types/dashboard/workspaces'
import { NewItemDialog } from '../items/new-item-dialog'
import { useNewItem } from '../items/use-new-item'
import { ShellLink } from '../ui/shell-link'
import { Bone } from '../ui/skeletons'
import { Tile } from '../ui/tile'
import {
  deploysSentence,
  peopleSentence,
  reuseSentence,
  sharedSentence,
} from './workspace-start-copy'

const CARD =
  'flex flex-col gap-3 rounded border border-border bg-background p-[18px] text-left transition-colors hover:border-foreground/20 disabled:opacity-60'

interface StartCardBodyProps {
  icon: LucideIcon
  title: string
  body: string
  cta: string
}

function StartCardBody({ icon: Icon, title, body, cta }: StartCardBodyProps) {
  return (
    <>
      <Tile tone="ok">
        <Icon />
      </Tile>
      <span className="flex flex-col gap-1">
        <span className="text-sm font-semibold text-foreground">{title}</span>{' '}
        <span className="text-sm leading-relaxed text-muted-foreground">{body}</span>
      </span>
      <span className="mt-auto text-xs font-medium text-status-success">{cta}</span>
    </>
  )
}

function BlankCard({ slugs }: { slugs: WorkspaceSlugs }) {
  const newItem = useNewItem()

  function handleClick() {
    newItem.start('workflow', 'blank')
  }

  return (
    <>
      {newItem.dialog && <NewItemDialog slugs={slugs} {...newItem.dialog} />}
      <button type="button" className={CARD} onClick={handleClick}>
        <StartCardBody
          icon={Plus}
          title="Start from blank"
          body="An empty canvas, no template."
          cta="New workflow"
        />
      </button>
    </>
  )
}

interface SummaryRowProps {
  icon: LucideIcon
  label: string
  children: ReactNode
  /** The link at the right; none for someone who can't act on it. */
  href?: string
  action: string
}

function SummaryRow({ icon: Icon, label, children, href, action }: SummaryRowProps) {
  return (
    <li className="flex flex-wrap items-center gap-3 px-5 py-3.5">
      <Icon aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
      <span className="w-[132px] shrink-0 text-xs text-muted-foreground">{label}</span>
      <span className="min-w-[160px] flex-1 text-sm text-foreground">{children}</span>
      {href && (
        <ShellLink href={href} className="text-xs font-medium text-status-success">
          {action}
        </ShellLink>
      )}
    </li>
  )
}

interface WorkspaceStartProps {
  slugs: WorkspaceSlugs
  workspace: ScopeWorkspace
  projectName: string
  /** Everyone who can open it. */
  people: WorkspaceFace[]
  sharedIn: SharedItem[]
  sharedOut: number
  readOnly: boolean
  /** Whether the viewer may change the project's accounts (project admins, org owners and admins). */
  canManageConnections: boolean
}

/**
 * `WsOverview`'s New state: nothing built yet, so the ways to start, then who
 * can open the workspace, where it deploys and what is shared.
 */
export function WorkspaceStart({
  slugs,
  workspace,
  projectName,
  people,
  sharedIn,
  sharedOut,
  readOnly,
  canManageConnections,
}: WorkspaceStartProps) {
  const viewer = useViewer()
  const connections = useProjectConnections(slugs.org, slugs.project)
  // The row still says where the workspace deploys; only its link needs the Connections pages.
  const connectionsPages = useFeatureOn('connections.ui')
  const libraryHref = workspacePath(slugs, 'scripts-nodes')
  const deploys = connections.data
    ? deploysSentence(
        connections.data.workspaces.find((row) => row.workspaceId === workspace.id),
        projectName,
      )
    : undefined
  const deploysAction = deploys === null ? 'Connect' : 'Change'
  const connectionsHref =
    deploys === null
      ? withNewDialog(projectPagePath(slugs, 'connections'), 'connection')
      : projectPagePath(slugs, 'connections')

  let deploysLine: ReactNode
  if (connections.isError) deploysLine = 'Couldn’t load the Cloudflare accounts'
  else if (deploys === undefined) deploysLine = <Bone className="h-4 w-48" />
  else deploysLine = deploys ?? `No Cloudflare account for ${workspace.name} yet`

  return (
    <>
      <section className="flex flex-col overflow-hidden rounded border border-border bg-card">
        <div className="flex flex-wrap items-center gap-2.5 border-b border-border px-5 py-4">
          <h2 className="text-sm font-semibold text-foreground">
            {readOnly ? `Nothing in ${workspace.name} yet` : `Start building in ${workspace.name}`}
          </h2>
          <span className="flex-1 text-xs text-muted-foreground">
            {readOnly ? 'You can open it, but not add to it' : 'Nothing here yet'}
          </span>
        </div>
        <div className="grid grid-cols-1 gap-3.5 p-5 md:grid-cols-2">
          {!readOnly && <BlankCard slugs={slugs} />}
          <ShellLink href={libraryHref} className={CARD}>
            <StartCardBody
              icon={Share2}
              title="Reuse what the project shares"
              body={reuseSentence(sharedIn, projectName)}
              cta="Open the library"
            />
          </ShellLink>
        </div>
      </section>

      <ul
        aria-label={`About ${workspace.name}`}
        className="flex flex-col divide-y divide-border overflow-hidden rounded border border-border bg-card"
      >
        <SummaryRow
          icon={Users}
          label="People"
          href={workspaceSettingsPath(slugs, 'members')}
          action="Manage"
        >
          {peopleSentence(
            people.map((entry) => entry.person),
            viewer.data?.id,
            workspace.name,
          )}
        </SummaryRow>
        <SummaryRow
          icon={Cloud}
          label="Deploys to"
          href={canManageConnections && connectionsPages ? connectionsHref : undefined}
          action={deploysAction}
        >
          {deploysLine}
        </SummaryRow>
        <SummaryRow icon={Share2} label="Shared" href={libraryHref} action="Scripts & nodes">
          {sharedSentence(sharedIn.length, sharedOut)}
        </SummaryRow>
      </ul>
    </>
  )
}
