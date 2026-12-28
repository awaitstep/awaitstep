import { useMemo } from 'react'
import { useAssistantStatus } from '../../data/dashboard/assistant-chats'
import { useHomeProjects, useOrgHomeSummary } from '../../data/dashboard/org-home'
import { useOrgPlace } from '../../data/dashboard/place'
import { useFeatureOn } from '../../lib/feature-switches'
import { OrgFirstScreen } from '../assistant/org-first-screen'
import { ListCardSkeleton, LoadingRegion, Bone } from '../ui/skeletons'
import { LoadError } from '../ui/load-error'
import { PageBody } from '../shell/page-intro'
import { recentProjects } from '../navigation/scope-memory'
import { EmptyOrg } from './empty-org'
import { NewProjectDialog } from './new-project-dialog'
import { OrgHome } from './org-home'

interface OrgHomePageProps {
  org: string
  /** `?new=project` opens the New project dialog. */
  dialog: string | undefined
  then: string | undefined
  onCloseDialog: () => void
}

function OrgHomeSkeleton() {
  return (
    <PageBody>
      <LoadingRegion label="Loading projects">
        <div aria-hidden="true" className="flex flex-wrap items-end gap-5">
          <Bone className="h-8 w-40" />
          <span className="ml-auto hidden gap-2.5 md:flex">
            <Bone className="h-14 w-28 rounded" />
            <Bone className="h-14 w-28 rounded" />
            <Bone className="h-14 w-28 rounded" />
          </span>
        </div>
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-4">
          <Bone className="h-44 rounded" />
          <Bone className="h-44 rounded" />
          <Bone className="h-44 rounded" />
        </div>
        <ListCardSkeleton rows={3} />
      </LoadingRegion>
    </PageBody>
  )
}

/** `/{org}/projects`: the org home, or for an org with no project yet the Assistant's first question, or the welcome where that is off. */
export function OrgHomePage({ org, dialog, then, onCloseDialog }: OrgHomePageProps) {
  const orgScope = useOrgPlace(org)
  const summary = useOrgHomeSummary(org)
  const mayStart = orgScope?.viewerCan.createProject.allowed ?? false
  const asksFirst = useFeatureOn('assistant') && mayStart && summary.data?.projects === 0
  const assistant = useAssistantStatus(org, { enabled: asksFirst })
  // Read once: opening a project reorders them, and the page is left by then.
  const recent = useMemo(() => recentProjects(org), [org])
  // Its first page, asked for beside the summary rather than after it.
  useHomeProjects(org, '', recent)

  function handleRetry() {
    void summary.refetch()
  }

  function handleDialogChange(open: boolean) {
    if (!open) onCloseDialog()
  }

  if (!orgScope) return null
  const orgInfo = { slug: org, name: orgScope.org.name, initial: orgScope.org.initial }

  let page
  if (summary.isError) {
    page = (
      <PageBody>
        <LoadError
          title="Couldn’t load your projects"
          detail="Nothing was changed. Your deployed workflows keep running."
          onRetry={handleRetry}
          retrying={summary.isFetching}
        />
      </PageBody>
    )
  } else if (!summary.data || (asksFirst && assistant.isLoading)) {
    page = <OrgHomeSkeleton />
  } else if (summary.data.projects === 0) {
    page =
      assistant.data && !assistant.data.off ? (
        <OrgFirstScreen key={org} org={org} status={assistant.data} />
      ) : (
        <EmptyOrg org={orgInfo} />
      )
  } else {
    page = (
      <OrgHome
        key={org}
        org={orgInfo}
        summary={summary.data}
        recent={recent}
        canCreateProject={mayStart}
      />
    )
  }

  return (
    <>
      {page}
      {dialog === 'project' && mayStart && (
        <NewProjectDialog
          open
          onOpenChange={handleDialogChange}
          org={orgInfo}
          then={then === 'import' ? 'import' : undefined}
        />
      )}
    </>
  )
}
