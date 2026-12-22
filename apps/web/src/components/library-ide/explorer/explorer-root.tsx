import { ChevronDown, ChevronRight, Plus } from 'lucide-react'
import type { ApiLibraryTreeItem, LibraryKind } from '../../../lib/library-api'
import type { LibraryRoot } from '../../../lib/library/explorer-tree'
import { itemRoot } from '../../../lib/library/ide-index'
import { Button } from '../../ui/button'
import { LibraryKindTile } from '../../library/parts/library-kind-tile'
import { ExplorerLine } from './explorer-line'
import { itemMenu } from './explorer-menus'
import { CreateRowIn, ExplorerNode, type TreeContext } from './explorer-node'
import { NewItemRow } from './new-item-row'

const ROOT_LABEL: Record<LibraryKind, string> = { module: 'Modules', node: 'Nodes' }
const NEW_LABEL: Record<LibraryKind, string> = { module: 'New module', node: 'New node' }

interface ExplorerRootProps {
  root: LibraryRoot
  ctx: TreeContext
  canCreate: boolean
  placeName: string
  activeItemId: string | null
  onSelectItem: (id: string) => void
}

/** `/modules` or `/nodes` (28d): collapsible, each item's tree, then the button that adds one. */
export function ExplorerRoot({
  root,
  ctx,
  canCreate,
  placeName,
  activeItemId,
  onSelectItem,
}: ExplorerRootProps) {
  const { state } = ctx
  const open = state.isOpen(root.path)
  const naming = state.editing?.kind === 'new-item' && state.editing.itemKind === root.kind

  function handleToggle() {
    state.toggle(root.path)
  }

  function handleNew() {
    state.beginNewItem(root.kind)
  }

  function handleItemClick(item: ApiLibraryTreeItem) {
    onSelectItem(item.id)
    state.toggle(itemRoot(item))
  }

  return (
    <div className="mb-1 border-b border-border last:border-b-0">
      <button
        type="button"
        onClick={handleToggle}
        aria-expanded={open}
        className="mx-2 flex h-8 w-[calc(100%-1rem)] items-center gap-1.5 rounded-md pl-1 pr-2 text-left text-xs font-semibold text-foreground transition-colors hover:bg-muted/40 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-ring"
      >
        {open ? (
          <ChevronDown className="size-3 shrink-0" aria-hidden="true" />
        ) : (
          <ChevronRight className="size-3 shrink-0" aria-hidden="true" />
        )}
        {ROOT_LABEL[root.kind]}
      </button>
      {open && root.items.length === 0 && !naming && (
        <p className="px-7 py-1.5 text-2xs text-muted-foreground">Nothing here yet.</p>
      )}
      {open &&
        root.items.map(({ item, children }) => {
          const path = itemRoot(item)
          const itemOpen = state.isOpen(path)
          return (
            <div key={item.id}>
              <ExplorerLine
                label={item.slug}
                depth={1}
                open={itemOpen}
                active={item.id === activeItemId && filePathIsOutside(ctx.activePath, path)}
                icon={
                  <LibraryKindTile
                    kind={item.kind}
                    className="size-4 rounded text-2xs leading-none"
                  />
                }
                title={item.name}
                menu={itemMenu(item, ctx)}
                onClick={() => handleItemClick(item)}
              />
              {itemOpen && <CreateRowIn folder={path} depth={2} ctx={ctx} />}
              {itemOpen &&
                children.map((child) => (
                  <ExplorerNode key={child.path} node={child} depth={2} ctx={ctx} />
                ))}
            </div>
          )
        })}
      {open && canCreate && naming && (
        <NewItemRow kind={root.kind} onSubmit={state.submitNewItem} onCancel={state.stopEditing} />
      )}
      {open && canCreate && (
        <div className="p-2">
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={handleNew}
            title={`${NEW_LABEL[root.kind]} in ${placeName}`}
            className="w-full border-dashed"
          >
            <Plus />
            {NEW_LABEL[root.kind]}
          </Button>
        </div>
      )}
    </div>
  )
}

/** The item row reads as selected while no file of it is the active tab. */
function filePathIsOutside(activePath: string | null, root: string): boolean {
  return activePath === null || !activePath.startsWith(`${root}/`)
}
