import { useEffect, useRef, useState } from 'react'
import { ChevronRight, Store, Search } from 'lucide-react'
import { isBuiltinNodeType } from '@awaitstep/ir'
import { isTypingTarget } from '../../lib/typing-target'
import { cn } from '../../lib/utils'
import { Button } from '../ui/button'
import { Input } from '../ui/input'
import { PaletteRow } from './node-palette-row'
import { useAddStep } from './use-add-step'
import { usePaletteGroups } from './use-palette-groups'
import { useCanvasLayoutStore } from '../../stores/canvas-layout-store'
import { AddTriggerRow } from '../trigger/add-trigger-row'

interface NodePaletteProps {
  /** Opens the marketplace over the canvas, keeping the graph mounted. */
  onBrowseMarketplace: () => void
}

export function NodePalette({ onBrowseMarketplace }: NodePaletteProps) {
  const open = useCanvasLayoutStore((s) => s.openTool === 'add-step')
  const showTool = useCanvasLayoutStore((s) => s.showTool)
  const addStep = useAddStep()
  const [searchTerm, setSearchTerm] = useState('')
  const [collapsed, setCollapsed] = useState<ReadonlySet<string>>(() => new Set())
  // A search opens every category, so no match hides in a closed one.
  const searching = searchTerm.trim() !== ''
  const searchRef = useRef<HTMLInputElement>(null)
  // Installs from the marketplace dialog refresh the list on close; a return
  // to the window reads it again, for installs made in another tab.
  const { groups: filteredGrouped, customNodes } = usePaletteGroups(searchTerm, open)

  // A: straight to the search, bringing the palette back if it was hidden.
  useEffect(() => {
    function handleKeyDown(e: KeyboardEvent) {
      // Prevented: the key was another shortcut's (the second of `g a`).
      if (e.defaultPrevented || e.key !== 'a' || e.metaKey || e.ctrlKey || e.altKey) return
      if (isTypingTarget(e.target)) return
      e.preventDefault()
      showTool('add-step')
      // Once shown: a hidden palette has no search to focus yet.
      requestAnimationFrame(() => searchRef.current?.focus())
    }
    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [showTool])

  function toggleGroup(key: string) {
    setCollapsed((current) => {
      const next = new Set(current)
      if (next.has(key)) next.delete(key)
      else next.add(key)
      return next
    })
  }

  if (!open) return null

  return (
    <div className="flex max-h-full w-xs max-w-[calc(100vw-7rem)] flex-col rounded-xl border border-border bg-card shadow-lg">
      <div className="border-b border-border px-3 py-2">
        <div className="relative flex items-center">
          <Search
            className="pointer-events-none absolute left-2.5 size-3.5 text-muted-foreground"
            aria-hidden="true"
          />
          <Input
            ref={searchRef}
            aria-label="Search nodes"
            placeholder="Search nodes…"
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.target.value)}
            className="h-8 pl-8 text-xs"
          />
        </div>
      </div>

      <AddTriggerRow />

      <div className="min-h-0 flex-1 overflow-y-auto px-1.5 pb-1.5">
        {filteredGrouped.map((group) => {
          const expanded = searching || !collapsed.has(group.key)
          const listId = `palette-group-${group.key}`
          return (
            <div key={group.key}>
              <div className="sticky -top-px z-10 bg-card pt-1">
                <Button
                  type="button"
                  variant="ghost"
                  aria-expanded={expanded}
                  aria-controls={listId}
                  disabled={searching}
                  onClick={() => toggleGroup(group.key)}
                  className="h-7 w-full justify-start gap-1.5 px-2 text-xs font-semibold text-muted-foreground disabled:opacity-100"
                >
                  <ChevronRight
                    aria-hidden="true"
                    className={cn(
                      'size-3.5 shrink-0 transition-transform',
                      expanded && 'rotate-90',
                    )}
                  />
                  <span className="flex-1 text-left">{group.label}</span>
                  <span className="font-normal tabular-nums">{group.nodes.length}</span>
                </Button>
              </div>
              {expanded && (
                <div id={listId} className="flex flex-col gap-1">
                  {group.nodes.map((def) => (
                    <PaletteRow
                      key={def.id}
                      definition={def}
                      source={customNodes.get(def.id)}
                      builtin={isBuiltinNodeType(def.id)}
                      onAdd={addStep}
                    />
                  ))}
                </div>
              )}
            </div>
          )
        })}
        {filteredGrouped.length === 0 && (
          <div className="py-6 text-center text-xs text-muted-foreground">
            No steps match your search
          </div>
        )}
      </div>

      {/* Educational hint */}
      <div className="border-t text-center border-border px-3 py-2 text-xs leading-relaxed text-muted-foreground">
        Drag a node onto the canvas or click to add it.
      </div>

      <div className="border-t border-border px-1.5 py-1.5">
        <Button
          type="button"
          variant="ghost"
          onClick={onBrowseMarketplace}
          className="h-7 w-full gap-2 rounded-lg px-2 text-xs font-normal text-muted-foreground hover:bg-muted/60 hover:text-foreground [&_svg]:size-3.5"
        >
          <Store aria-hidden="true" />
          Browse Marketplace
        </Button>
      </div>
    </div>
  )
}
