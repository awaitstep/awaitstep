import type { LocalCanvasWorkflow } from '@awaitstep/ir'
import { Button } from '../ui/button'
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
    <main className="mx-auto flex min-h-dvh w-full max-w-2xl flex-col gap-6 px-6 py-10">
      <header className="flex items-center gap-3">
        <LocalLogo />
        <h1 className="text-lg font-semibold text-foreground">Pick a workflow</h1>
      </header>
      {[...groups].map(([title, listed]) => (
        <section key={title} aria-label={title} className="flex flex-col gap-1.5">
          <h2 className="text-xs font-medium text-muted-foreground">{title}</h2>
          <ul className="flex flex-col overflow-hidden rounded-xl border border-border bg-card">
            {listed.map((workflow) => (
              <li key={workflow.path} className="border-b border-border/60 last:border-b-0">
                <WorkflowRow workflow={workflow} onOpen={onOpen} />
              </li>
            ))}
          </ul>
        </section>
      ))}
    </main>
  )
}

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
    <Button
      type="button"
      variant="ghost"
      onClick={handleOpen}
      className="h-auto w-full flex-col items-start gap-0.5 rounded-none px-4 py-3 text-left"
    >
      <span className="text-sm font-medium text-foreground">{workflow.name || workflow.path}</span>
      <span className="font-mono text-2xs text-muted-foreground">{workflow.path}</span>
    </Button>
  )
}
