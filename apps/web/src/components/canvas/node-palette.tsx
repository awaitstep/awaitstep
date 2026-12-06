import { useEffect, useRef, useState } from 'react'
import { Store, Search } from 'lucide-react'
import { isBuiltinNodeType, type NodeType } from '@awaitstep/ir'
import { isTypingTarget } from '../../lib/typing-target'
import { PaletteRow } from './node-palette-row'
import { usePaletteGroups } from './use-palette-groups'
import { useCanvasLayoutStore } from '../../stores/canvas-layout-store'
import { AddTriggerRow } from '../trigger/add-trigger-row'

interface NodePaletteProps {
  onAddNode: (type: NodeType) => void
  /** Opens the marketplace over the canvas, keeping the graph mounted. */
  onBrowseMarketplace: () => void
}

export function NodePalette({ onAddNode, onBrowseMarketplace }: NodePaletteProps) {
  const open = useCanvasLayoutStore((s) => s.paletteOpen)
  const setOpen = useCanvasLayoutStore((s) => s.setPaletteOpen)
  const [searchTerm, setSearchTerm] = useState('')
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
      setOpen(true)
      // Once shown: a hidden palette has no search to focus yet.
      requestAnimationFrame(() => searchRef.current?.focus())
    }
    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [setOpen])

  if (!open) return null

  return (
    <div className="flex max-h-full w-xs flex-col rounded border border-border bg-card shadow-lg">
      <div className="border-b border-border px-3 py-2">
        <div className="flex items-center gap-2 rounded-md border border-border bg-background px-2 py-1.5">
          <Search className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
          <input
            ref={searchRef}
            type="text"
            aria-label="Search nodes"
            placeholder="Search nodes…"
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.target.value)}
            className="min-w-0 flex-1 bg-transparent text-xs text-foreground outline-none placeholder:text-muted-foreground"
          />
        </div>
      </div>

      <AddTriggerRow />

      <div className="min-h-0 flex-1 overflow-y-auto px-1.5 pb-1.5">
        {filteredGrouped.map((group) => (
          <div key={group.key}>
            <div className="sticky -top-px z-10 flex items-center justify-between bg-card px-2 pb-1 pt-2">
              <span className="text-xs font-semibold text-muted-foreground">{group.label}</span>
              <span className="text-xs tabular-nums text-muted-foreground">
                {group.nodes.length}
              </span>
            </div>
            <div className="flex flex-col gap-1">
              {group.nodes.map((def) => (
                <PaletteRow
                  key={def.id}
                  definition={def}
                  source={customNodes.get(def.id)}
                  builtin={isBuiltinNodeType(def.id)}
                  onAdd={onAddNode}
                />
              ))}
            </div>
          </div>
        ))}
        {filteredGrouped.length === 0 && (
          <div className="py-6 text-center text-xs text-muted-foreground">
            No nodes match your search
          </div>
        )}
      </div>

      {/* Educational hint */}
      <div className="border-t text-center border-border px-3 py-2 text-xs leading-relaxed text-muted-foreground">
        Drag a node onto the canvas or click to add it.
      </div>

      <div className="border-t border-border px-1.5 py-1.5">
        <button
          type="button"
          onClick={onBrowseMarketplace}
          className="flex w-full items-center justify-center gap-2 rounded-lg px-2 py-1.5 text-xs text-muted-foreground transition-colors hover:bg-muted/60 hover:text-foreground"
        >
          <Store className="h-3.5 w-3.5" aria-hidden="true" />
          Browse Marketplace
        </button>
      </div>
    </div>
  )
}
