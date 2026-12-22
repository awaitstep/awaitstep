import type { MouseEvent, ReactNode } from 'react'
import { openUsedFile } from '../../lib/ide/step-actions'
import { useFileLabel } from './file-labels-context'

/** One label and value row of a node inspector in Code. */
export function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <>
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="min-w-0 break-words text-foreground">{children}</dd>
    </>
  )
}

/** A project path that opens the file in the editor. */
export function FileLink({ path }: { path: string }) {
  const labels = useFileLabel()
  function handleClick() {
    openUsedFile(path)
  }
  return (
    <button
      type="button"
      onClick={handleClick}
      className="max-w-full truncate rounded font-mono text-2xs text-primary-ink underline-offset-2  focus-visible:outline focus-visible:outline-1 focus-visible:outline-ring"
    >
      {labels.path(path)}
    </button>
  )
}

/** One of an inspector's actions: Settings, Edit on canvas, Remove. */
export function ActionButton({
  icon,
  onClick,
  disabled,
  title,
  children,
}: {
  icon: ReactNode
  onClick: (event: MouseEvent<HTMLButtonElement>) => void
  disabled?: boolean
  title: string
  children: ReactNode
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      title={title}
      className="inline-flex h-7 items-center gap-1.5 rounded border border-border px-2 text-2xs font-medium text-foreground transition-colors hover:bg-muted/60 disabled:cursor-not-allowed disabled:text-muted-foreground disabled:hover:bg-transparent"
    >
      {icon}
      {children}
    </button>
  )
}
