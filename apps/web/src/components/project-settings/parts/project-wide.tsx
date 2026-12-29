import { Braces, Share2, Users } from 'lucide-react'
import { useProjectSummary } from '../../../data/dashboard/projects'
import { projectPagePath, type ProjectSlugs } from '../../../lib/dashboard-paths'
import { plural, pluralNoun } from '../../../lib/plural'
import { AvatarStack } from '../../ui/avatar-stack'
import { Badge } from '../../ui/badge'
import { SectionHeader } from '../../ui/section-header'
import { Bone, LoadingRegion } from '../../ui/skeletons'
import { ScopeChip } from '../../ui/workspace-dot'
import { WorkspaceLoadError } from '../../workspaces/workspace-load-error'
import { ProjectPoolCard } from './project-pool-card'

function PoolSkeleton() {
  return (
    <LoadingRegion label="Loading the project-wide items">
      <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
        {Array.from({ length: 3 }, (_, i) => (
          <Bone key={i} className="h-40 rounded" />
        ))}
      </div>
    </LoadingRegion>
  )
}

/** "5 variables, 2 set here, 3 from Acme": the parts that are not zero. */
function variablesCaption(
  variables: { total: number; own: number; inherited: number },
  orgName: string,
): string {
  const parts = [pluralNoun(variables.total, 'variable')]
  if (variables.own > 0 && variables.inherited > 0) parts.push(`${variables.own} set here`)
  if (variables.inherited > 0) parts.push(`${variables.inherited} from ${orgName}`)
  return parts.join(', ')
}

function MoreChip({ count }: { count: number }) {
  if (count <= 0) return null
  return <Badge className="font-normal text-muted-foreground">+{count}</Badge>
}

interface ProjectWideProps {
  slugs: ProjectSlugs
  orgName: string
}

/** What every workspace of the project inherits: its admins, variables and shared items. */
export function ProjectWide({ slugs, orgName }: ProjectWideProps) {
  const summary = useProjectSummary(slugs.org, slugs.project)

  function handleRetry() {
    void summary.refetch()
  }

  let poolBody
  if (summary.isError) {
    poolBody = (
      <WorkspaceLoadError
        what="the project-wide items"
        error={summary.error}
        onRetry={handleRetry}
        retrying={summary.isFetching}
      />
    )
  } else if (!summary.data) {
    poolBody = <PoolSkeleton />
  } else {
    const { admins, variables, shared, projectKeys } = summary.data
    // The count is the big number; the caption carries only its noun.
    const sharedCaption = `${pluralNoun(shared.count, 'item')} shared with every workspace`
    poolBody = (
      <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
        <ProjectPoolCard
          href={projectPagePath(slugs, 'members')}
          icon={Users}
          tone="info"
          title="Members & keys"
          count={admins.count}
          caption={`${pluralNoun(admins.count, 'admin')} can open every workspace`}
        >
          <span className="flex items-center gap-2.5">
            <AvatarStack people={admins.people} />
            <Badge className="font-normal">{plural(projectKeys, 'project key')}</Badge>
          </span>
        </ProjectPoolCard>
        <ProjectPoolCard
          href={projectPagePath(slugs, 'variables')}
          icon={Braces}
          tone="warn"
          title="Variables"
          count={variables.total}
          caption={variablesCaption(variables, orgName)}
        >
          <span className="flex flex-wrap gap-1.5">
            {variables.first.map((name) => (
              <Badge key={name} className="rounded-md font-mono font-normal">
                {name}
              </Badge>
            ))}
            <MoreChip count={variables.total - variables.first.length} />
          </span>
        </ProjectPoolCard>
        <ProjectPoolCard
          href={projectPagePath(slugs, 'shared')}
          icon={Share2}
          tone="ok"
          title="Workflows & functions"
          count={shared.count}
          caption={sharedCaption}
        >
          <span className="flex flex-wrap gap-1.5">
            {shared.first.map((item) => (
              <ScopeChip
                key={item.id}
                colour={item.from.colour}
                title={`${item.name} · ${item.from.name}`}
              >
                {item.name} · {item.from.name}
              </ScopeChip>
            ))}
            <MoreChip count={shared.count - shared.first.length} />
          </span>
        </ProjectPoolCard>
      </div>
    )
  }

  return (
    <section className="flex flex-col gap-3.5">
      <SectionHeader title="Project-wide" caption="Every workspace inherits these." />
      {poolBody}
    </section>
  )
}
