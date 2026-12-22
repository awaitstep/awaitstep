import { ArrowRight, Plus } from 'lucide-react'
import { workflowTemplates } from '../../lib/workflow-templates'
import { useCanvasLayoutStore } from '../../stores/canvas-layout-store'
import { Button } from '../ui/button'
import { TemplateCard } from './template-card'
import { useLoadTemplate } from './use-load-template'

const FEATURED = ['order-fulfillment', 'approval', 'inbound-webhook']
const featured = FEATURED.flatMap((id) => workflowTemplates.find((t) => t.id === id) ?? [])

/** What a canvas with no steps shows: add the first one, or start from a template. */
export function CanvasEmptyState({ onSeeTemplates }: { onSeeTemplates?: () => void }) {
  const showTool = useCanvasLayoutStore((s) => s.showTool)
  const loadTemplate = useLoadTemplate()

  function handleAdd() {
    showTool('add-step')
  }

  return (
    <div className="pointer-events-none absolute inset-0 z-[5] flex items-center justify-center overflow-y-auto px-4 pb-24 pt-6">
      <div className="flex w-full max-w-[780px] flex-col items-center [&>*]:pointer-events-auto">
        <Button
          type="button"
          variant="outline"
          onClick={handleAdd}
          className="h-36 w-[260px] flex-col gap-4 rounded-2xl border-dashed bg-card text-base font-semibold"
        >
          <span className="flex size-11 items-center justify-center rounded-xl bg-primary text-primary-foreground [&_svg]:size-5">
            <Plus aria-hidden="true" />
          </span>
          Add first step
        </Button>
        {onSeeTemplates && (
          <>
            <p className="mb-4 mt-12 text-sm text-muted-foreground">Or start from a template</p>
            <div className="hidden w-full grid-cols-3 gap-3.5 md:grid">
              {featured.map((template) => (
                <TemplateCard key={template.id} template={template} onSelect={loadTemplate} />
              ))}
            </div>
            <Button type="button" variant="ghost" onClick={onSeeTemplates} className="mt-4 gap-2">
              See all templates
              <ArrowRight className="size-3.5" aria-hidden="true" />
            </Button>
          </>
        )}
      </div>
    </div>
  )
}
