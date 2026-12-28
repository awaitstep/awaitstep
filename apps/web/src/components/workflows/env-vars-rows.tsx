import { useState, type ReactNode } from 'react'
import { Braces, Eye, EyeOff, Globe, Lock, Plus, Trash2, Unlink } from 'lucide-react'
import { MASKED_SECRET_VALUE, splitSecretName } from '../../lib/env-var-parser'
import { linkedGlobal, needsValue, type DraftEnvRow } from '../../lib/workflows/env-vars'
import { cn } from '../../lib/utils'
import { Button } from '../ui/button'
import { Input } from '../ui/input'

const COLUMNS = 'grid grid-cols-[minmax(0,2fr)_minmax(0,3fr)] items-center'

/** The list every variable sits in, under one line of column names. */
export function EnvVarsList({ children, footer }: { children: ReactNode; footer?: ReactNode }) {
  return (
    <div className="overflow-hidden rounded-lg border border-border">
      <div
        aria-hidden="true"
        className={cn(COLUMNS, 'h-8 bg-muted/40 text-2xs font-medium text-muted-foreground')}
      >
        <span className="pl-9">Name</span>
        <span className="pl-3">Value</span>
      </div>
      <ul className="divide-y divide-border border-t border-border">{children}</ul>
      {footer && <div className="border-t border-border p-1">{footer}</div>}
    </div>
  )
}

/** A field that is the list's own cell: no box until it is typed in. */
const CELL_INPUT =
  'h-9 rounded-none border-0 font-mono text-xs focus-visible:ring-1 focus-visible:ring-inset'

interface EnvRowFieldsProps {
  row: DraftEnvRow
  /** Whether the list is on screen: put away, it covers a revealed secret again. */
  shown: boolean
  disabled: boolean
  /** Just added: the name is what comes next. */
  autoFocus: boolean
  /** The name is there: its value is what comes next. */
  focusValue: boolean
  onChange: (patch: Partial<DraftEnvRow>) => void
  onToggleLink: () => void
  onRemove: () => void
}

/** One variable: name, value (or the global it points at), link and delete. */
export function EnvRowFields({
  row,
  shown,
  disabled,
  autoFocus,
  focusValue,
  onChange,
  onToggleLink,
  onRemove,
}: EnvRowFieldsProps) {
  const [revealed, setRevealed] = useState(false)
  if (!shown && revealed) setRevealed(false)
  const { isSecret } = splitSecretName(row.name.trim())
  const global = linkedGlobal(row.value)
  const missing = needsValue(row) && global === null
  const typed = row.value !== '' && row.value !== MASKED_SECRET_VALUE

  function handleName(event: React.ChangeEvent<HTMLInputElement>) {
    // No spaces in a name: one before SECRET_ would hide the prefix.
    onChange({ name: event.target.value.replace(/\s/g, '').toUpperCase() })
  }

  function handleValue(event: React.ChangeEvent<HTMLInputElement>) {
    onChange({ value: event.target.value })
  }

  function handleReveal() {
    setRevealed((shown) => !shown)
  }

  const KindIcon = isSecret ? Lock : Braces

  return (
    <li className={cn(COLUMNS, 'min-h-9 transition-colors hover:bg-muted/20')}>
      <div className="relative flex items-center">
        <span
          title={isSecret ? 'Encrypted' : undefined}
          className={cn(
            'pointer-events-none absolute left-3',
            isSecret ? 'text-primary-ink' : 'text-muted-foreground/60',
          )}
        >
          <KindIcon className="size-3.5" aria-hidden="true" />
          {isSecret && <span className="sr-only">Encrypted</span>}
        </span>
        <Input
          aria-label="Variable name"
          value={row.name}
          onChange={handleName}
          disabled={disabled}
          autoComplete="off"
          autoFocus={autoFocus}
          spellCheck={false}
          placeholder="NAME"
          className={cn(CELL_INPUT, 'pl-9')}
        />
      </div>
      <div className="flex h-9 min-w-0 items-center border-l border-border pr-1">
        {global !== null ? (
          <div className="flex min-w-0 flex-1 items-center gap-2 px-3 text-xs">
            <Globe className="size-3.5 shrink-0 text-primary-ink" aria-hidden="true" />
            <span className="shrink-0 text-muted-foreground">From global</span>
            <span className="truncate font-mono text-foreground">{global}</span>
          </div>
        ) : (
          <Input
            aria-label="Value"
            type={isSecret && !revealed ? 'password' : 'text'}
            // Not a login: keep password managers from offering to save or fill it.
            autoComplete={isSecret ? 'new-password' : 'off'}
            data-1p-ignore=""
            data-lpignore="true"
            value={row.value}
            onChange={handleValue}
            autoFocus={focusValue}
            disabled={disabled}
            spellCheck={false}
            placeholder={missing ? 'Needs a value' : 'Value'}
            className={cn(CELL_INPUT, missing && 'placeholder:text-status-warning')}
          />
        )}
        {global === null && isSecret && typed && (
          <RowButton
            label={revealed ? 'Hide value' : 'Reveal value'}
            pressed={revealed}
            onClick={handleReveal}
          >
            {revealed ? <EyeOff aria-hidden="true" /> : <Eye aria-hidden="true" />}
          </RowButton>
        )}
        {/* In words while there is nothing to lose; typed over, it steps back to its icon. */}
        {missing && !disabled && (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={onToggleLink}
            title="Read the global variable of this name"
            className="h-7 shrink-0 gap-1.5 px-2 text-xs text-muted-foreground hover:text-foreground [&_svg]:size-3.5"
          >
            <Globe aria-hidden="true" />
            Use global
          </Button>
        )}
        {!disabled && (
          <>
            {!missing && row.name.trim() !== '' && (
              <RowButton
                label={global !== null ? 'Stop using the global' : 'Use the global of this name'}
                pressed={global !== null}
                onClick={onToggleLink}
              >
                {global !== null ? <Unlink aria-hidden="true" /> : <Globe aria-hidden="true" />}
              </RowButton>
            )}
            <RowButton label="Delete variable" onClick={onRemove} danger>
              <Trash2 aria-hidden="true" />
            </RowButton>
          </>
        )}
      </div>
    </li>
  )
}

interface RowButtonProps {
  label: string
  pressed?: boolean
  danger?: boolean
  onClick: () => void
  children: ReactNode
}

function RowButton({ label, pressed, danger, onClick, children }: RowButtonProps) {
  return (
    <Button
      type="button"
      variant="ghost"
      size="icon"
      aria-label={label}
      aria-pressed={pressed}
      title={label}
      onClick={onClick}
      className={cn(
        'size-7 shrink-0 text-muted-foreground [&_svg]:size-3.5',
        danger ? 'hover:text-destructive' : 'hover:text-foreground',
      )}
    >
      {children}
    </Button>
  )
}

interface EmptyEnvVarsProps {
  canEdit: boolean
  onAdd: () => void
  onImport: () => void
}

/** Shown when there are no variables: what they are for, and the two ways to start. */
export function EmptyEnvVars({ canEdit, onAdd, onImport }: EmptyEnvVarsProps) {
  return (
    <div className="flex flex-col items-center gap-1 px-6 py-6 text-center">
      <span className="mb-1 flex h-10 w-10 items-center justify-center rounded-lg bg-muted text-muted-foreground">
        <Braces className="h-5 w-5" />
      </span>
      <p className="text-sm text-foreground">No variables yet</p>
      <p className="max-w-sm text-xs text-muted-foreground">
        Add a key your steps read with{' '}
        <code className="font-mono text-foreground/80">env.NAME</code>. Prefix{' '}
        <code className="font-mono text-foreground/80">SECRET_</code> to encrypt.
      </p>
      {canEdit && (
        <div className="mt-3 flex items-center gap-2">
          <Button type="button" variant="outline" size="sm" onClick={onAdd} className="gap-1.5">
            <Plus className="h-3.5 w-3.5" />
            Add variable
          </Button>
          <Button type="button" variant="ghost" size="sm" onClick={onImport}>
            Import from .env
          </Button>
        </div>
      )}
    </div>
  )
}
