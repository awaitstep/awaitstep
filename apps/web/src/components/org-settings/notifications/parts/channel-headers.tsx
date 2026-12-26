import { Plus, X } from 'lucide-react'
import { format } from 'date-fns'
import { MAX_CHANNEL_HEADERS, type ChannelProblem } from '@awaitstep/ir'
import { Button } from '../../../ui/button'
import { FieldGroup } from '../../../ui/form-field'
import { Input } from '../../../ui/input'
import { newHeader, sentHeaders, type ChannelDraft, type HeaderDraft } from './channel-draft'
import { problemAt } from './channel-problems'
import { SavedSecret } from './saved-secret'

interface ChannelHeadersProps {
  draft: ChannelDraft
  /** A new address is typed: every value is typed again. */
  moved: boolean
  problems: readonly ChannelProblem[]
  onChange: (headers: HeaderDraft[]) => void
}

/** A webhook's headers: names shown, saved values only replaced. */
export function ChannelHeaders({ draft, moved, problems, onChange }: ChannelHeadersProps) {
  const { headers } = draft
  const sent = sentHeaders(draft)

  function change(key: number, next: Partial<HeaderDraft>) {
    onChange(headers.map((header) => (header.key === key ? { ...header, ...next } : header)))
  }

  function handleAdd() {
    onChange([...headers, newHeader()])
  }

  function handleRemove(key: number) {
    onChange(headers.filter((header) => header.key !== key))
  }

  function errorOf(header: HeaderDraft): string | undefined {
    const at = `headers.${sent.indexOf(header)}`
    return problemAt(problems, `${at}.name`) ?? problemAt(problems, `${at}.value`)
  }

  function removeButton({ key, name }: HeaderDraft) {
    return (
      <Button
        type="button"
        variant="ghost"
        size="icon"
        className="size-8 shrink-0 text-muted-foreground"
        aria-label={name ? `Remove ${name}` : 'Remove header'}
        onClick={() => handleRemove(key)}
      >
        <X className="size-3.5" aria-hidden="true" />
      </Button>
    )
  }

  return (
    <FieldGroup
      legend={
        <>
          Headers
          <span className="ml-1.5 font-normal text-muted-foreground">
            Optional, up to {MAX_CHANNEL_HEADERS}
          </span>
        </>
      }
      hint={moved && headers.length > 0 ? 'New address: type each header value again.' : undefined}
      error={problemAt(problems, 'headers')}
    >
      {headers.map((header) => {
        const error = errorOf(header)
        const kept = header.value === null && !moved
        return (
          <div key={header.key} className="flex flex-col gap-1">
            {kept ? (
              <SavedSecret
                name={header.name}
                note={`Value saved ${format(new Date(header.savedAt ?? 0), 'd MMM')}`}
                replaces={`the value of ${header.name}`}
                onReplace={() => change(header.key, { value: '' })}
              >
                {removeButton(header)}
              </SavedSecret>
            ) : (
              <div className="flex items-center gap-2">
                <Input
                  aria-label="Header name"
                  value={header.name}
                  readOnly={header.savedAt !== undefined}
                  onChange={(event) => change(header.key, { name: event.target.value })}
                  placeholder="Name"
                  className="w-2/5 shrink-0 font-mono"
                />
                <Input
                  aria-label={header.name ? `Value for ${header.name}` : 'Header value'}
                  aria-invalid={error ? true : undefined}
                  value={header.value ?? ''}
                  onChange={(event) => change(header.key, { value: event.target.value })}
                  placeholder={header.placeholder ?? 'Value'}
                  autoComplete="off"
                  className="min-w-0 flex-1 font-mono"
                />
                {removeButton(header)}
              </div>
            )}
            {error && (
              <p role="alert" className="text-xs text-status-error">
                {error}
              </p>
            )}
          </div>
        )
      })}
      {headers.length < MAX_CHANNEL_HEADERS && (
        <Button type="button" variant="ghost" size="sm" className="w-fit" onClick={handleAdd}>
          <Plus aria-hidden="true" />
          Add header
        </Button>
      )}
    </FieldGroup>
  )
}
