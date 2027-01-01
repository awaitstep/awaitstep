import { configFields, type WorkflowNode } from '@awaitstep/ir'
import { X } from 'lucide-react'
import { Button } from '../ui/button'
import { useNodeRegistry } from '../../contexts/node-registry-context'

interface LocalNodeDetailsProps {
  node: WorkflowNode
  onClose: () => void
}

/** A value as the files hold it: text as it is, anything else as JSON. */
function shown(value: unknown): string {
  return typeof value === 'string' ? value : JSON.stringify(value, null, 2)
}

/**
 * A node's inputs as the files hold them, to read and not to change. A step's
 * code is its own file, so it is left out; a variable shows by name, as the
 * files only ever hold its name.
 */
export function LocalNodeDetails({ node, onClose }: LocalNodeDetailsProps) {
  const { registry } = useNodeRegistry()
  const definition = registry.get(node.type)
  // Named as the dashboard names them; an id only where the node has no definition here.
  const fields = definition ? configFields(definition) : {}
  const label = (key: string) => (Object.hasOwn(fields, key) ? fields[key]!.label : key)
  const inputs = Object.entries(node.data).filter(([key]) => key !== 'code')
  return (
    <aside
      aria-label="Node details"
      className="flex max-h-[70vh] w-80 flex-col overflow-hidden rounded-xl border border-border bg-card shadow-lg"
    >
      <div className="flex items-center justify-between gap-2 py-2 pl-3 pr-2">
        <div className="flex min-w-0 flex-col gap-0.5">
          <span className="truncate text-xs font-semibold text-foreground">{node.name}</span>
          <span className="text-2xs text-muted-foreground">{definition?.name ?? node.type}</span>
        </div>
        <Button
          type="button"
          variant="ghost"
          size="icon"
          onClick={onClose}
          title="Close"
          aria-label="Close node details"
          className="size-7 text-muted-foreground"
        >
          <X className="size-3.5" aria-hidden="true" />
        </Button>
      </div>
      {inputs.length > 0 && (
        <dl className="flex min-h-0 flex-col gap-2 overflow-y-auto border-t border-border/60 p-3">
          {inputs.map(([key, value]) => (
            <div key={key} className="flex flex-col gap-0.5">
              <dt className="text-2xs text-muted-foreground">{label(key)}</dt>
              <dd className="whitespace-pre-wrap break-words font-mono text-xs text-foreground">
                {shown(value)}
              </dd>
            </div>
          ))}
        </dl>
      )}
    </aside>
  )
}
