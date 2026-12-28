import { useRef } from 'react'
import { useCreateItem } from '../../data/dashboard/items'
import { newItemPath, type WorkspaceSlugs } from '../../lib/dashboard-paths'
import { workflowTemplates, type WorkflowTemplate } from '../../lib/workflow-templates'
import { TemplateCard } from '../canvas/template-card'
import { useGoTo } from '../navigation/router-shell-link'

const SUGGESTED = ['inbound-webhook', 'approval', 'new-user-onboarding']
const suggested = SUGGESTED.flatMap((id) => workflowTemplates.find((t) => t.id === id) ?? [])

/** Three templates to begin with: picking one makes a workflow of its name and opens it on the canvas. */
export function SuggestedTemplates({ slugs }: { slugs: WorkspaceSlugs }) {
  const goTo = useGoTo()
  const picked = useRef<string>(undefined)
  const create = useCreateItem(slugs, {
    onCreated: (item) => goTo(newItemPath(slugs, item, { template: picked.current })),
  })
  // Until the editor opens: a second click would make a second workflow.
  const busy = create.isPending || create.isSuccess

  function handleSelect(template: WorkflowTemplate) {
    picked.current = template.id
    create.mutate({ kind: 'workflow', name: template.name, description: template.description })
  }

  return (
    <div className="flex flex-col gap-3">
      <h2 className="text-sm font-semibold">Suggested templates</h2>
      <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
        {suggested.map((template) => (
          <TemplateCard
            key={template.id}
            template={template}
            onSelect={handleSelect}
            disabled={busy}
          />
        ))}
      </div>
    </div>
  )
}
