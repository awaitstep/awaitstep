import type { ReactNode } from 'react'

/** One titled block of the Details pane, ruled off from the next. */
export function DetailsSection({
  title,
  action,
  note,
  children,
}: {
  title: string
  action?: ReactNode
  note?: string
  children: ReactNode
}) {
  return (
    <section
      aria-label={title}
      className="flex flex-col gap-2 border-b border-border px-4 py-3.5 last:border-b-0"
    >
      <div className="flex min-h-6 items-center gap-2">
        <h3 className="flex-1 text-xs font-semibold text-foreground">{title}</h3>
        {action}
      </div>
      {children}
      {note && <p className="text-2xs leading-relaxed text-muted-foreground">{note}</p>}
    </section>
  )
}

/** A Details list line: an icon, what it is, and a word about it at the end. */
export function DetailsRow({
  icon,
  note,
  children,
}: {
  icon?: ReactNode
  note?: ReactNode
  children: ReactNode
}) {
  return (
    <li className="flex min-h-8 items-center gap-2 text-xs [&>svg]:size-3.5 [&>svg]:shrink-0 [&>svg]:text-muted-foreground">
      {icon}
      <span className="min-w-0 flex-1 truncate text-foreground">{children}</span>
      {typeof note === 'string' ? (
        <span className="shrink-0 text-2xs text-muted-foreground">{note}</span>
      ) : (
        note
      )}
    </li>
  )
}

/** The muted line a Details block shows when it has nothing to list. */
export function DetailsEmpty({ children }: { children: ReactNode }) {
  return <p className="text-xs text-muted-foreground">{children}</p>
}
