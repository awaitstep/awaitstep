import { useState } from 'react'
import { Plus } from 'lucide-react'
import { orgPath, projectWorkspacesPath, workspacePath } from '../../lib/dashboard-paths'
import { timeAgoOrDay } from '../../lib/time'
import { useHomeProjects, type OrgHomeSummary } from '../../data/dashboard/org-home'
import { useDebouncedValue } from '../../hooks/use-debounced-value'
import type { FailingItem } from '../../types/dashboard/runs'
import { AskBar } from '../assistant/ask-bar'
import { ActionCard } from '../ui/action-card'
import { buttonVariants } from '../ui/button'
import { SearchField } from '../ui/search-field'
import { LoadMoreButton } from '../ui/load-more-button'
import { LoadError } from '../ui/load-error'
import { ShellLink } from '../ui/shell-link'
import { Bone } from '../ui/skeletons'
import { StatTile } from '../ui/tile'
import { homeNotices } from '../../extensions/account-pages'
import { useEnabledExtensions } from '../../extensions/registry'
import { PageBody, PageIntro } from '../shell/page-intro'
import { TopBarContent } from '../navigation/top-bar-slot'
import { ProjectCard } from './parts/project-card'
import { RecentActivity } from './recent-activity'

interface OrgHomeProps {
  org: { slug: string; name: string }
  summary: OrgHomeSummary
  /** The projects opened here, latest first. */
  recent: string[]
  canCreateProject: boolean
}

function failingHref(org: string, item: FailingItem): string {
  return workspacePath({ org, project: item.project.slug, workspace: item.workspace.slug }, 'runs')
}

function CardBones() {
  return [0, 1, 2].map((i) => (
    <li key={i} aria-hidden="true">
      <Bone className="h-44 rounded" />
    </li>
  ))
}

/** The org home: what's here, how it's doing, and what happened lately. */
export function OrgHome({ org, summary, recent, canCreateProject }: OrgHomeProps) {
  const extensions = useEnabledExtensions()
  const [query, setQuery] = useState('')
  const search = useDebouncedValue(query.trim(), 250)
  const projects = useHomeProjects(org.slug, search, recent)
  const shown = projects.data ?? []
  const { failing } = summary

  function handleRetry() {
    void projects.refetch()
  }

  function handleMore() {
    void projects.fetchNextPage()
  }

  const newProjectHref = `${orgPath(org.slug)}?new=project`
  const firstFailing = failing.first

  const newProjectButton = canCreateProject && (
    <ShellLink href={newProjectHref} className={buttonVariants({ size: 'sm' })}>
      <Plus aria-hidden="true" />
      New project
    </ShellLink>
  )

  return (
    <>
      <TopBarContent>
        <SearchField
          label="Search projects and workspaces"
          placeholder="Search projects and workspaces"
          value={query}
          onChange={setQuery}
          pageSearch
        />
        {newProjectButton}
      </TopBarContent>
      <PageBody>
        {homeNotices(extensions).map(({ id, Notice }) => (
          <Notice key={id} />
        ))}
        <PageIntro
          title="Projects"
          description="Open a project to work in its workspaces."
          aside={
            <span className="hidden flex-wrap gap-2.5 md:flex">
              <StatTile value={summary.projects} label="Projects" />
              <StatTile value={summary.deployed} label="Workflows deployed" />
              <StatTile
                value={failing.count}
                label="Failing now"
                tone={failing.count > 0 ? 'danger' : undefined}
                href={firstFailing ? failingHref(org.slug, firstFailing) : undefined}
              />
            </span>
          }
        />
        <AskBar org={org.slug} />
        <div className="flex flex-col gap-3 md:hidden">
          {firstFailing && (
            <ShellLink
              href={failingHref(org.slug, firstFailing)}
              className="flex items-center gap-3 rounded border border-destructive/40 bg-tone-fail px-3.5 py-3 text-sm"
            >
              <span aria-hidden="true" className="size-2 shrink-0 rounded-full bg-status-error" />
              <span className="min-w-0 flex-1">
                <strong className="font-semibold">{firstFailing.item.name}</strong> is failing
              </span>
              <span className="text-2xs text-status-error">
                {firstFailing.workspace.name} · {timeAgoOrDay(firstFailing.run.createdAt)}
              </span>
            </ShellLink>
          )}
        </div>
        <ul
          aria-label="Projects"
          className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-4"
        >
          {projects.isPending && <CardBones />}
          {shown.map((project) => (
            // min-w-0 at each level: a grid or flex item won't shrink below its
            // content otherwise, and a long card spills into the next column.
            <li key={project.id} className="flex min-w-0">
              <div className="min-w-0 flex-1 [&>a]:h-full">
                <ProjectCard
                  project={project}
                  href={projectWorkspacesPath({ org: org.slug, project: project.slug })}
                />
              </div>
            </li>
          ))}
          {canCreateProject && !query && (
            <li className="flex min-w-0 [&>a]:min-w-0 [&>a]:flex-1">
              <ActionCard
                href={newProjectHref}
                icon={Plus}
                tone="ok"
                title="New project"
                description="Comes with a Default workspace. Add more as teams need them."
                variant="dashed"
              />
            </li>
          )}
        </ul>
        {projects.isError && (
          <LoadError
            title="Couldn’t load your projects"
            detail="Nothing was changed. Your deployed workflows keep running."
            onRetry={handleRetry}
            retrying={projects.isFetching}
          />
        )}
        {projects.isSuccess && !projects.isPlaceholderData && shown.length === 0 && (
          <p role="status" className="text-sm text-muted-foreground">
            No project or workspace matches “{search}”.
          </p>
        )}
        <LoadMoreButton
          hasMore={projects.hasNextPage}
          loading={projects.isFetchingNextPage}
          onClick={handleMore}
        />
        <RecentActivity org={org.slug} items={summary.activity} />
      </PageBody>
    </>
  )
}
