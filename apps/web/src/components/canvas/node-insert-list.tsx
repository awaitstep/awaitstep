import { useState, type ChangeEvent } from 'react'
import { Search } from 'lucide-react'
import { isBuiltinNodeType, type NodeType } from '@awaitstep/ir'
import { Input } from '../ui/input'
import { PaletteRow } from './node-palette-row'
import { usePaletteGroups } from './use-palette-groups'

interface NodeInsertListProps {
  /** Where the step will go: "Add a step after Load order". */
  title: string
  onPick: (type: NodeType) => void
}

/** The list a + on the canvas opens. */
export function NodeInsertList({ title, onPick }: NodeInsertListProps) {
  const [search, setSearch] = useState('')
  const { groups, customNodes } = usePaletteGroups(search)

  function handleSearchChange(event: ChangeEvent<HTMLInputElement>) {
    setSearch(event.target.value)
  }

  return (
    <>
      <h3 className="shrink-0 truncate px-3 pb-1 pt-3 text-xs font-semibold text-foreground">
        {title}
      </h3>
      <div className="border-b border-border px-3 py-2">
        <div className="relative flex items-center">
          <Search
            className="pointer-events-none absolute left-2.5 h-3.5 w-3.5 text-muted-foreground"
            aria-hidden
          />
          <Input
            autoFocus
            aria-label="Search steps"
            value={search}
            onChange={handleSearchChange}
            placeholder="Search steps…"
            className="h-8 pl-8 text-xs"
          />
        </div>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto px-1.5 pb-1.5">
        {groups.map((group) => (
          <section key={group.key} aria-label={group.label}>
            <h4 className="flex items-center justify-between px-2 pb-1 pt-2.5 text-2xs font-semibold uppercase tracking-wider text-muted-foreground">
              {group.label}
              <span className="font-mono font-normal tabular-nums">{group.nodes.length}</span>
            </h4>
            {group.nodes.map((definition) => (
              <PaletteRow
                key={definition.id}
                mode="pick"
                definition={definition}
                source={customNodes.get(definition.id)}
                builtin={isBuiltinNodeType(definition.id)}
                onAdd={onPick}
              />
            ))}
          </section>
        ))}
        {groups.length === 0 && (
          <p className="py-6 text-center text-xs text-muted-foreground">No steps match.</p>
        )}
      </div>
    </>
  )
}
