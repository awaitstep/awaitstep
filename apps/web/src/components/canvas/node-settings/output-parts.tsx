import { useId } from 'react'
import type { OutputField } from '@awaitstep/ir'
import { CopyIconButton } from '../../ui/copy-icon-button'
import { Label } from '../../ui/label'

/** "Later steps use it as": the name a node's value travels under, with Copy. */
export function NameField({ name }: { name: string }) {
  const id = useId()
  return (
    <div className="flex flex-col gap-2">
      <Label htmlFor={id} className="text-xs font-medium text-foreground/80">
        Later steps use it as
      </Label>
      <span className="flex items-center gap-2">
        <output
          id={id}
          className="flex h-10 min-w-0 flex-1 items-center rounded-md border border-input bg-background px-3"
        >
          <span className="truncate rounded bg-status-success/10 px-1.5 py-0.5 font-mono text-xs text-status-success">
            {name}
          </span>
        </output>
        <CopyIconButton value={name} label="Name" className="size-7" />
      </span>
    </div>
  )
}

/** The fields a node's value has, by name and type, as its definition lists them. */
export function ValueList({
  title,
  fields,
}: {
  title: string
  fields: Record<string, OutputField>
}) {
  const entries = Object.entries(fields)
  if (entries.length === 0) return null
  return (
    <div className="flex flex-col gap-2">
      <span className="text-xs font-medium text-foreground/80">{title}</span>
      <ul className="flex flex-col overflow-hidden rounded-lg border border-border">
        {entries.map(([name, field]) => (
          <li
            key={name}
            className="flex min-h-9 items-center gap-2.5 border-t border-border/60 px-2.5 first:border-t-0"
          >
            <span className="font-mono text-sm text-foreground">{name}</span>
            <span className="font-mono text-2xs text-muted-foreground">{field.type}</span>
            <span className="flex-1" />
            {field.description && (
              <span className="truncate text-right text-xs text-muted-foreground">
                {field.description}
              </span>
            )}
          </li>
        ))}
      </ul>
    </div>
  )
}
