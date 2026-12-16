import { Share2, ShieldCheck } from 'lucide-react'
import { useWorkspaceWelcome } from '../../data/dashboard/setup'
import {
  projectPagePath,
  withNewDialog,
  workspacePath,
  workspaceSettingsPath,
  type WorkspaceSlugs,
} from '../../lib/dashboard-paths'
import { plural } from '../../lib/plural'
import type { ItemKind } from '../../types/dashboard/items'
import { AvatarStack } from '../ui/avatar-stack'
import { Badge } from '../ui/badge'
import { buttonVariants } from '../ui/button'
import { EmptyState } from '../ui/empty-state'
import { SectionHeader } from '../ui/section-header'
import { ShellLink } from '../ui/shell-link'
import { ScopeChip } from '../ui/workspace-dot'
import { NewItemButton } from '../items/item-actions'
import { ITEM_KIND_PAGE } from '../items/item-kind'
import { NewItemDialog } from '../items/new-item-dialog'
import { useNewItem } from '../items/use-new-item'
import { AvailableCard } from './parts/available-card'
import { FannedTiles } from './parts/fanned-tiles'

interface EmptyWorkspaceProps {
  slugs: WorkspaceSlugs
  /** The list page it shows on: Import opens its dialog there. */
  kind: ItemKind
  workspaceName: string
  projectName: string
  readOnly: boolean
}

/** The `EmptyWorkspace` board: nothing built yet, and what the workspace already has. */
export function EmptyWorkspace({
  slugs,
  kind,
  workspaceName,
  projectName,
  readOnly,
}: EmptyWorkspaceProps) {
  const welcome = useWorkspaceWelcome(slugs).data
  // One dialog for both buttons.
  const newItem = useNewItem()

  const admins = welcome?.projectAdmins
  const shared = welcome?.shared
  const moreShared = shared ? shared.count - shared.first.length : 0
  const importHref = withNewDialog(workspacePath(slugs, ITEM_KIND_PAGE[kind]), 'import')
  const heroActions = readOnly ? null : (
    <>
      <NewItemButton slugs={slugs} kind="workflow" size="default" newItem={newItem} />
      <NewItemButton
        slugs={slugs}
        kind="script"
        size="default"
        variant="outline"
        newItem={newItem}
      />
      <ShellLink href={importHref} className={buttonVariants({ variant: 'outline' })}>
        Import
      </ShellLink>
    </>
  )

  return (
    <>
      <EmptyState
        icon={<FannedTiles />}
        size="lg"
        tone="welcome"
        headingLevel={1}
        title={`Nothing in ${workspaceName} yet`}
        description={`What you build here is visible only to people with access to ${workspaceName}. Share it later for other workspaces to use.`}
        actions={heroActions}
      />
      {newItem.dialog && <NewItemDialog slugs={slugs} {...newItem.dialog} />}
      <SectionHeader
        title={`Already available in ${workspaceName}`}
        caption="Project defaults and what other workspaces share"
      />
      <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
        <AvailableCard
          href={workspaceSettingsPath(slugs, 'members')}
          icon={ShieldCheck}
          tone="info"
          title={`Inherited from ${projectName}`}
          subtitle="Applies here automatically"
          cta={`Add people only to ${workspaceName}`}
        >
          <span className="flex flex-col gap-2.5">
            {admins && admins.count > 0 && (
              <span className="flex items-center gap-2.5 text-xs text-foreground/90">
                <AvatarStack people={admins.first} />
                {plural(admins.count, 'project admin')}
              </span>
            )}
            {welcome && (
              <span className="flex flex-wrap gap-1.5">
                <Badge variant="default" className="font-normal">
                  {plural(welcome.projectKeys, 'project key')}
                </Badge>
                <Badge variant="default" className="font-normal">
                  {plural(welcome.variables, 'variable')}
                </Badge>
              </span>
            )}
          </span>
        </AvailableCard>
        <AvailableCard
          // The board links Workflows, which is this page while it's empty; the
          // project's shared workflows and functions lists the same items.
          href={projectPagePath(slugs, 'shared')}
          icon={Share2}
          tone="ok"
          title={`Shared with ${workspaceName}`}
          subtitle="Call these from your workflows"
          cta="See shared items"
        >
          <span className="flex flex-wrap gap-1.5">
            {shared?.first.map((item) => (
              <ScopeChip
                key={item.id}
                colour={item.from.colour}
                title={`${item.name} · ${item.from.name}`}
              >
                {item.name} · {item.from.name}
              </ScopeChip>
            ))}
            {moreShared > 0 && (
              <Badge className="font-normal text-muted-foreground">+{moreShared}</Badge>
            )}
            {shared?.count === 0 && (
              <span className="text-xs text-muted-foreground">
                Nothing shared in {projectName} yet
              </span>
            )}
          </span>
        </AvailableCard>
      </div>
    </>
  )
}
