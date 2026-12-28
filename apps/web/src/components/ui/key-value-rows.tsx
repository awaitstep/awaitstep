import { useState } from 'react'
import { Plus, X } from 'lucide-react'
import { Button } from './button'
import { CodeEditor } from './code-editor'
import { Input } from './input'

export type FlatObject = Record<string, string | number | boolean>

interface Row {
  key: string
  value: string
  /** The value as saved, so a number or boolean nobody retyped stays one. */
  saved?: string | number | boolean
}

/** Whether a value can be drawn as rows: a plain object of text, numbers or booleans. */
export function isFlatObject(value: unknown): value is Record<string, string | number | boolean> {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return false
  return Object.values(value).every((v) => ['string', 'number', 'boolean'].includes(typeof v))
}

function rowsOf(value: unknown): Row[] {
  if (!isFlatObject(value)) return []
  return Object.entries(value).map(([key, v]) => ({ key, value: String(v), saved: v }))
}

/** The object the rows make; a row without a key is still being typed and adds nothing. */
function objectOf(rows: Row[]): FlatObject | undefined {
  const entries = rows
    .filter((row) => row.key.trim() !== '')
    .map((r) => [
      r.key.trim(),
      r.saved !== undefined && String(r.saved) === r.value ? r.saved : r.value,
    ])
  return entries.length > 0 ? Object.fromEntries(entries) : undefined
}

function sameObject(a: unknown, b: unknown): boolean {
  return JSON.stringify(a ?? null) === JSON.stringify(b ?? null)
}

interface KeyValueRowsProps {
  /** The saved object; anything that isn't a flat object opens as JSON. */
  value: unknown
  /** The new object, or `undefined` once it is empty. */
  onChange: (value: unknown) => void
  /** The add button's words, e.g. "Add header". */
  addLabel: string
  /** What the rows are, e.g. "Headers": the title of the JSON editor opened larger. */
  label?: string
  keyPlaceholder?: string
  valuePlaceholder?: string
  readOnly?: boolean
  /** Ids and `aria-*` from `FormField`, passed on to the group. */
  id?: string
  'aria-describedby'?: string
  'aria-labelledby'?: string
  'aria-invalid'?: boolean
  'aria-required'?: boolean
}

/** Key–value pairs as rows, with the same object one click away as JSON. */
export function KeyValueRows({
  value,
  onChange,
  addLabel,
  label,
  keyPlaceholder = 'Name',
  valuePlaceholder = 'Value',
  readOnly = false,
  ...groupProps
}: KeyValueRowsProps) {
  const [asJson, setAsJson] = useState(() => value != null && !isFlatObject(value))
  const [rows, setRows] = useState<Row[]>(() => rowsOf(value))
  // A value from outside (another editor, a reload) replaces the rows; the
  // rows' own writes come back equal and leave a half-typed row alone.
  const [seen, setSeen] = useState(value)
  if (seen !== value) {
    setSeen(value)
    if (!sameObject(objectOf(rows), value)) setRows(rowsOf(value))
  }
  const canShowRows = value == null || isFlatObject(value)

  function write(next: Row[]) {
    setRows(next)
    const object = objectOf(next)
    if (!sameObject(object, value)) onChange(object)
  }

  function handleKeyChange(index: number, key: string) {
    write(rows.map((row, i) => (i === index ? { ...row, key } : row)))
  }

  function handleValueChange(index: number, text: string) {
    write(rows.map((row, i) => (i === index ? { ...row, value: text } : row)))
  }

  function handleRemove(index: number) {
    write(rows.filter((_, i) => i !== index))
  }

  function handleAdd() {
    setRows([...rows, { key: '', value: '' }])
  }

  function handleJsonChange(text: string) {
    if (!text.trim()) {
      onChange(undefined)
      return
    }
    try {
      // `null` is no object: it clears the field, as emptying it does.
      onChange(JSON.parse(text) ?? undefined)
    } catch {
      // Half-typed JSON stays in the editor until it parses.
    }
  }

  function handleShowJson() {
    setAsJson(true)
  }

  function handleShowRows() {
    setRows(rowsOf(value))
    setAsJson(false)
  }

  // A value that stopped being flat (an undo, another editor) can only be shown as JSON.
  if (asJson || !canShowRows) {
    return (
      <span role="group" {...groupProps} className="flex flex-col gap-2">
        <CodeEditor
          value={value == null ? '' : JSON.stringify(value, null, 2)}
          onChange={handleJsonChange}
          debounceMs={300}
          language="json"
          height="120px"
          title={label}
          readOnly={readOnly}
        />
        {canShowRows && (
          <span className="flex justify-end">
            <ModeButton onClick={handleShowRows}>Edit as rows</ModeButton>
          </span>
        )}
      </span>
    )
  }

  return (
    <span role="group" {...groupProps} className="flex flex-col gap-2">
      {rows.map((row, index) => (
        <span key={index} className="flex items-center gap-2">
          <Input
            aria-label={keyPlaceholder}
            value={row.key}
            onChange={(e) => handleKeyChange(index, e.target.value)}
            debounceMs={300}
            placeholder={keyPlaceholder}
            readOnly={readOnly}
            className="w-2/5 shrink-0 font-mono"
          />
          <Input
            aria-label={valuePlaceholder}
            value={row.value}
            onChange={(e) => handleValueChange(index, e.target.value)}
            debounceMs={300}
            placeholder={valuePlaceholder}
            readOnly={readOnly}
            className="min-w-0 flex-1 font-mono"
          />
          <Button
            type="button"
            variant="ghost"
            size="icon"
            aria-label="Remove"
            disabled={readOnly}
            onClick={() => handleRemove(index)}
            className="size-7 shrink-0 text-muted-foreground hover:text-foreground"
          >
            <X className="size-3.5" aria-hidden="true" />
          </Button>
        </span>
      ))}
      <span className="flex items-center justify-between">
        <Button
          type="button"
          variant="ghost"
          size="sm"
          disabled={readOnly}
          onClick={handleAdd}
          className="-ml-2 h-7 gap-1.5 px-2 text-xs"
        >
          <Plus className="size-3.5" aria-hidden="true" />
          {addLabel}
        </Button>
        <ModeButton onClick={handleShowJson}>Edit as JSON</ModeButton>
      </span>
    </span>
  )
}

function ModeButton({ onClick, children }: { onClick: () => void; children: string }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="text-xs font-medium text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
    >
      {children}
    </button>
  )
}
