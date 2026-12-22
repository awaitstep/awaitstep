import { ChevronDown, ChevronRight, MoreHorizontal } from 'lucide-react'
import type { TreeNode } from '../../../lib/ide/file-tree'
import { cn } from '../../../lib/utils'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '../../ui/dropdown-menu'
import { keepFocusOnField } from './focus-name-field'
import { FileIcon } from '../../ide/file-icon'

export interface RowMenuItem {
  label: string
  onSelect: () => void
  danger?: boolean
}

interface RowProps {
  label: string
  depth: number
  /** A folder: shows its chevron and toggles. */
  open?: boolean
  active?: boolean
  dirty?: boolean
  muted?: boolean
  /** A word at the row's end: "Published". */
  note?: string
  title?: string
  icon?: React.ReactNode
  menu?: RowMenuItem[]
  onClick: () => void
}

/** One explorer line: a folder or a file, with its `…` menu (28f). */
export function ExplorerLine({
  label,
  depth,
  open,
  active,
  dirty,
  muted,
  note,
  title,
  icon,
  menu,
  onClick,
}: RowProps) {
  const folder = open !== undefined
  return (
    <div
      className={cn(
        'group mx-2 flex h-8 items-center gap-1 rounded-md pr-1 text-xs transition-colors',
        active ? 'bg-muted text-foreground' : 'text-foreground hover:bg-muted/40',
      )}
      style={{ paddingLeft: `${depth * 12}px` }}
    >
      <button
        type="button"
        onClick={onClick}
        title={title}
        aria-expanded={folder ? open : undefined}
        aria-current={active ? 'true' : undefined}
        className={cn(
          'flex h-full min-w-0 flex-1 items-center gap-1.5 rounded-md text-left focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-ring',
          muted && !active && 'text-muted-foreground',
        )}
      >
        {folder ? (
          open ? (
            <ChevronDown className="size-3 shrink-0 text-muted-foreground" aria-hidden="true" />
          ) : (
            <ChevronRight className="size-3 shrink-0 text-muted-foreground" aria-hidden="true" />
          )
        ) : (
          <span className="w-3 shrink-0" />
        )}
        {icon}
        <span className="truncate">{label}</span>
        {dirty && (
          <span
            aria-label="unsaved"
            className="ml-1 size-1.5 shrink-0 rounded-full bg-status-warning"
          />
        )}
        {note && <span className="ml-auto pr-1 text-2xs text-muted-foreground">{note}</span>}
      </button>
      {menu && menu.length > 0 && (
        <DropdownMenu>
          <DropdownMenuTrigger
            aria-label={`Actions for ${label}`}
            className="flex size-5 items-center justify-center rounded text-muted-foreground opacity-0 hover:bg-muted group-hover:opacity-100 focus:opacity-100 data-[state=open]:opacity-100"
          >
            <MoreHorizontal className="size-3.5" aria-hidden="true" />
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start" onCloseAutoFocus={keepFocusOnField}>
            {menu.map((item) => (
              <DropdownMenuItem
                key={item.label}
                onSelect={item.onSelect}
                className={item.danger ? 'text-status-error' : undefined}
              >
                {item.label}
              </DropdownMenuItem>
            ))}
          </DropdownMenuContent>
        </DropdownMenu>
      )}
    </div>
  )
}

export function fileIconOf(node: TreeNode) {
  return node.kind === 'file' ? <FileIcon role="module" /> : null
}
