import type { LocalCanvasWorkflow } from '@awaitstep/ir'
import { ChevronRight, Workflow } from 'lucide-react'
import { cn } from '../../lib/utils'
import { LINKED_ROW, STRETCHED_LINK } from '../ui/linked-row'
import { LIST_ROW_TEXT_CLASS, ListCard, listRowClass } from '../ui/list-card'
import { Tile } from '../ui/tile'
import { LocalLogo } from './local-logo'

interface LocalWorkflowListProps {
  workflows: LocalCanvasWorkflow[]
  onOpen: (path: string) => void
}

/** `organization/project/…` as its two leading folders; a shorter path has no project. */
function placeOf(path: string): { organization: string; project: string } {
  const [organization = '', project = ''] = path.split('/')
  return { organization, project }
}

/** The workflow folders of the repository, grouped by project, to open one. */
export function LocalWorkflowList({ workflows, onOpen }: LocalWorkflowListProps) {
  const places = workflows.map((workflow) => placeOf(workflow.path))
  const severalOrganizations = new Set(places.map((place) => place.organization)).size > 1
  const groups = new Map<string, LocalCanvasWorkflow[]>()
  for (const [index, workflow] of workflows.entries()) {
    const { organization, project } = places[index]!
    const title = severalOrganizations ? `${organization} / ${project}` : project
    groups.set(title, [...(groups.get(title) ?? []), workflow])
  }

  return (
    <main className="min-h-dvh bg-background">
      <div className="mx-auto flex w-full max-w-4xl flex-col gap-8 px-6 py-10">
        <header className="flex flex-col items-start gap-5">
          <LocalLogo />
          <div className="flex flex-col gap-1">
            <h1 className="text-xl font-semibold text-foreground">Workflows</h1>
            <p className="text-sm text-muted-foreground">
              The workflows in this folder. Pick one to open its canvas.
            </p>
          </div>
        </header>
        {[...groups].map(([title, listed]) => (
          <section key={title} aria-label={title} className="flex flex-col gap-2.5">
            <h2 className="text-xs font-medium text-muted-foreground">{title}</h2>
            <ListCard label={title}>
              {listed.map((workflow) => (
                <WorkflowRow key={workflow.path} workflow={workflow} onOpen={onOpen} />
              ))}
            </ListCard>
          </section>
        ))}
      </div>
    </main>
  )
}

/** One workflow, as a row of the dashboard's Workflows list: the whole row opens it. */
function WorkflowRow({
  workflow,
  onOpen,
}: {
  workflow: LocalCanvasWorkflow
  onOpen: (path: string) => void
}) {
  function handleOpen() {
    onOpen(workflow.path)
  }
  return (
    <li className={cn(listRowClass(true), LINKED_ROW)}>
      <Tile>
        <Workflow />
      </Tile>
      <div className={LIST_ROW_TEXT_CLASS}>
        <button
          type="button"
          onClick={handleOpen}
          className={cn('w-fit text-left text-sm font-semibold text-foreground', STRETCHED_LINK)}
        >
          {workflow.name || workflow.path}
        </button>
        <span className="font-mono text-2xs text-muted-foreground">{workflow.path}</span>
      </div>
      <ChevronRight aria-hidden="true" className="hidden size-4 text-muted-foreground sm:block" />
    </li>
  )
}
